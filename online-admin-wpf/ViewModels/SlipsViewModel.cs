using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using OnlineLotto.Wpf.Services;
using OnlineLotto.Wpf.Views;

namespace OnlineLotto.Wpf.ViewModels;

public sealed record SlipStatus(string Value, string Label)
{
    public override string ToString() => Label;
}

// အရောင်း / အဝယ် are one slip book; this only narrows the list to one side of it.
public sealed record SlipKind(string Value, string Label)
{
    public override string ToString() => Label;
}

public partial class SlipLine : ObservableObject
{
    public required TicketItemDto Source { get; init; }
    // A Buy slip (အဝယ်) stores negative units.  The grid shows how many units were bought, a
    // plain positive figure, and SlipsViewModel puts the sign back on before it sends the edit.
    public bool IsBuy { get; init; }
    public int Id => Source.Id;
    public string BetType => Source.BetType;
    public bool IsGrouped => Source.GroupId is not null;
    // A grouped input such as 25R / 1အပါ represents many saved detail rows.  It must be
    // ungrouped first; editing or deleting one hidden child would be misleading.
    public bool CanEditLine => !IsGrouped;
    public string Label => $"{BetType} · {Number}";
    [ObservableProperty] string _number = "";
    [ObservableProperty] int _units;
    [ObservableProperty] decimal _discount;
}

public partial class SlipsViewModel : ObservableObject
{
    readonly Session _session;
    public ObservableCollection<TermDto> Terms { get; } = [];
    public ObservableCollection<UserDto> People { get; } = [];
    public ObservableCollection<SlipStatus> Statuses { get; } =
    [new("", "အားလုံး"), new("active", "ထိုးထား"), new("won", "ပေါက်"), new("lost", "မပေါက်"), new("cancelled", "ပယ်ဖျက်")];
    public ObservableCollection<SlipKind> Kinds { get; } =
    [new("", "ရောင်း + ဝယ်"), new("sale", "အရောင်းသာ"), new("purchase", "အဝယ်သာ")];
    public ObservableCollection<TicketSummaryDto> Slips { get; } = [];
    public ObservableCollection<SlipLine> Lines { get; } = [];

    [ObservableProperty] TermDto? _selectedTerm;
    [ObservableProperty] SlipStatus? _selectedStatus;
    [ObservableProperty] SlipKind? _selectedKind;
    [ObservableProperty] UserDto? _selectedPerson;
    [ObservableProperty] TicketSummaryDto? _selectedSlip;
    [ObservableProperty] SlipLine? _selectedLine;
    [ObservableProperty] string _detailTitle = "စလစ်တစ်ခုကို ရွေးပါ";
    [ObservableProperty] string? _message;
    [ObservableProperty] bool _busy;
    int _loadVersion;

    public bool CanEdit => _session.User.Role is "admin" or "master" && SelectedSlip?.CanManage == 1 && SelectedSlip.Status == "active";
    bool IsBuySlip => SelectedSlip?.Kind == "purchase";

    public SlipsViewModel(Session session)
    {
        _session = session;
        SelectedStatus = Statuses[0];
        SelectedKind = Kinds[0];
        BindTerms();
    }

    public void BindTerms()
    {
        Terms.Clear();
        foreach (var term in _session.FolderTerms) Terms.Add(term);
        SelectedTerm = _session.ActiveTerm is { } active ? Terms.FirstOrDefault(t => t.Id == active.Id) : Terms.FirstOrDefault();
    }

    partial void OnSelectedTermChanged(TermDto? value) => ReloadForFilter();
    partial void OnSelectedStatusChanged(SlipStatus? value) => ReloadForFilter();
    partial void OnSelectedKindChanged(SlipKind? value) => ReloadForFilter();
    partial void OnSelectedPersonChanged(UserDto? value) => ReloadForFilter();

    void ReloadForFilter()
    {
        // Changing either selector immediately narrows the upper slip list; no extra View click.
        if (!Busy) _ = LoadAsync();
    }

    public async Task BindPeopleAsync()
    {
        try
        {
            var people = await _session.Api.GetAsync<List<UserDto>>("api/users?role=user");
            People.Clear();
            foreach (var person in people.Where(p => p.Status == "active")) People.Add(person);
        }
        catch (ApiException ex) { Message = ex.Message; }
    }

    partial void OnSelectedSlipChanged(TicketSummaryDto? value) => OnPropertyChanged(nameof(CanEdit));

    // Selection is awaited by the view. The old fire-and-forget property callback could overlap
    // with the ListView's SelectionChanged event, leaving the numbers panel empty.
    public async Task OpenSlipAsync(TicketSummaryDto? slip)
    {
        if (SelectedSlip?.Id != slip?.Id) SelectedSlip = slip;
        await LoadDetailAsync(slip);
    }

    async Task LoadDetailAsync(TicketSummaryDto? slip)
    {
        Lines.Clear();
        if (slip is null) { DetailTitle = "စလစ်တစ်ခုကို ရွေးပါ"; return; }
        try
        {
            var ticket = await _session.Api.GetAsync<TicketDto>($"api/tickets/{slip.Id}");
            if (SelectedSlip?.Id != slip.Id) return;
            var buy = ticket.Kind == "purchase";
            DetailTitle = buy
                ? $"{ticket.SlipNo} · အဝယ် · {ticket.Username} · {Math.Abs(ticket.NetAmount):N0} Ks ပေးပြီး"
                : $"{ticket.SlipNo} · {ticket.Username} · {ticket.NetAmount:N0} Ks";
            var groups = ticket.Groups.ToDictionary(group => group.Id);
            foreach (var item in ticket.Items)
            {
                if (item.GroupId is { } groupId && groups.TryGetValue(groupId, out var group))
                {
                    // Only the first child is used as the action anchor.  The detail itself is
                    // shown once with the original input, exactly as on the mobile slip.
                    if (Lines.Any(line => line.Source.GroupId == groupId)) continue;
                    Lines.Add(new SlipLine { Source = item, IsBuy = buy, Number = group.Input, Units = group.Units, Discount = item.Discount });
                    continue;
                }
                Lines.Add(new SlipLine { Source = item, IsBuy = buy, Number = item.Number, Units = Math.Abs(item.Units), Discount = item.Discount });
            }
        }
        catch (ApiException ex)
        {
            DetailTitle = $"စလစ် detail မရပါ · {ex.Message}";
            Message = ex.Message;
        }
        catch (Exception ex)
        {
            // JSON/data-contract errors must be visible in the tab rather than disappearing in an
            // unobserved async selection task.
            DetailTitle = $"စလစ် detail မရပါ · {ex.Message}";
            Message = ex.Message;
        }
    }

    [RelayCommand]
    async Task LoadAsync()
    {
        var loadVersion = ++_loadVersion;
        Busy = true; Message = null;
        try
        {
            var q = "api/tickets?limit=500";
            if (SelectedTerm is not null) q += $"&term_id={SelectedTerm.Id}";
            if (!string.IsNullOrEmpty(SelectedStatus?.Value)) q += $"&status={SelectedStatus.Value}";
            if (!string.IsNullOrEmpty(SelectedKind?.Value)) q += $"&kind={SelectedKind.Value}";
            if (SelectedPerson is not null) q += $"&user_id={SelectedPerson.Id}";
            var rows = await _session.Api.GetAsync<List<TicketSummaryDto>>(q);
            if (loadVersion != _loadVersion) return;
            Slips.Clear();
            foreach (var row in rows) Slips.Add(row);
            SelectedSlip = Slips.FirstOrDefault();
            await LoadDetailAsync(SelectedSlip);
        }
        catch (ApiException ex) { Message = ex.Message; }
        finally { Busy = false; }
    }

    [RelayCommand]
    async Task SaveLineAsync(SlipLine? line)
    {
        await OpenLineEditAsync(line);
    }

    public async Task OpenLineEditAsync(SlipLine? line)
    {
        // Opening the dialog must not depend on a stale list-row permission value.  The API
        // still enforces permission when the user presses Save.
        if (line is null || SelectedSlip is null) return;
        var edit = SlipEditDialog.Ask(System.Windows.Application.Current.MainWindow, line);
        if (edit is null) return;
        await ApplyLineAsync(edit);
    }

    public async Task ApplyLineAsync(SlipEditResult edit)
    {
        if (SelectedSlip is null || !CanEdit) return;
        // The API takes units exactly as they are stored: negative on a Buy slip, positive on a
        // sale, 0 to drop the line on either.  The dialog only ever deals in positive figures.
        var sign = IsBuySlip ? -1 : 1;
        try
        {
            if (edit.Ungroup)
                await _session.Api.PatchAsync<TicketDto>($"api/tickets/{SelectedSlip.Id}/items", new
                {
                    items = new[] { new { id = edit.Line.Id, units = sign * edit.Line.Units, ungroup = true } },
                });
            else if (edit.Line.IsGrouped)
                await _session.Api.PatchAsync<TicketDto>($"api/tickets/{SelectedSlip.Id}/groups/{edit.Line.Source.GroupId}", new { units = edit.Units, discount = edit.Discount });
            else
                await _session.Api.PatchAsync<TicketDto>($"api/tickets/{SelectedSlip.Id}/items", new
                {
                    items = new[] { new { id = edit.Line.Id, number = edit.Number, units = sign * edit.Units, discount = edit.Discount } },
                });
            Message = "စလစ်လိုင်းကို ပြင်ပြီးပါပြီ";
            await LoadAsync();
        }
        catch (ApiException ex) { Message = ex.Message; }
    }

    [RelayCommand]
    async Task ChangeSlipUserAsync(TicketSummaryDto? slip)
    {
        if (slip is null || !(_session.User.Role is "admin" or "master") || slip.CanManage != 1) return;
        // The B-<dealer>-NNNN slip number names its dealer, so moving the slip would make the
        // number itself wrong.  Say so rather than leaving the combo box looking changed.
        if (slip.Kind == "purchase")
        {
            Message = "အဝယ်စလစ်၏ ဒိုင်ကို ဤနေရာတွင် မပြောင်းနိုင်ပါ (စလစ်နံပါတ်တွင် ဒိုင်အမည် ပါဝင်သည်)";
            await LoadAsync();
            return;
        }
        try
        {
            await _session.Api.PatchAsync<TicketDto>($"api/tickets/{slip.Id}/user", new { user_id = slip.UserId });
            Message = $"{slip.SlipNo} ၏ user ကို ပြောင်းပြီးပါပြီ";
            await LoadAsync();
        }
        catch (ApiException ex) { Message = ex.Message; }
    }

    [RelayCommand]
    async Task DeleteLineAsync(SlipLine? line)
    {
        if (line is null || SelectedSlip is null || !CanEdit) return;
        try
        {
            await _session.Api.PatchAsync<TicketDto>($"api/tickets/{SelectedSlip.Id}/items", new
            {
                items = new[] { new { id = line.Id, units = 0 } },
            });
            Message = "စလစ်လိုင်းကို ဖျက်ပြီးပါပြီ";
            await LoadAsync();
        }
        catch (ApiException ex) { Message = ex.Message; }
    }

    [RelayCommand]
    async Task DeleteSlipAsync(TicketSummaryDto? slip = null)
    {
        if (slip is not null) SelectedSlip = slip;
        if (SelectedSlip is null || !CanEdit) return;
        try
        {
            var buy = IsBuySlip;
            await _session.Api.PostAsync<TicketDto>($"api/tickets/{SelectedSlip.Id}/cancel");
            Message = buy
                ? "အဝယ်စလစ်ကို ဖျက်ပြီး ဒိုင်ထံ ပေးထားသော ငွေကို ပြန်နုတ်ပြီးပါပြီ"
                : "စလစ်ကို ဖျက်ပြီး wallet သို့ refund ပြန်ပေးပြီးပါပြီ";
            await LoadAsync();
        }
        catch (ApiException ex) { Message = ex.Message; }
    }

    [RelayCommand]
    async Task PrintSlipAsync(TicketSummaryDto? slip)
    {
        slip ??= SelectedSlip;
        if (slip is null) return;
        try
        {
            await _session.Api.PostAsync<object>($"api/tickets/{slip.Id}/print");
            Message = $"{slip.SlipNo} ကို print အတွက် မှတ်တမ်းတင်ပြီးပါပြီ";
            await LoadAsync();
        }
        catch (ApiException ex) { Message = ex.Message; }
    }

    [RelayCommand]
    async Task SendSlipAsync(TicketSummaryDto? slip)
    {
        slip ??= SelectedSlip;
        if (slip is null) return;
        try
        {
            var ticket = await _session.Api.GetAsync<TicketDto>($"api/tickets/{slip.Id}");
            var groups = ticket.Groups.ToDictionary(group => group.Id);
            var visibleLines = ticket.Items.Where(item => item.GroupId is null || !ticket.Items.Any(other => other.GroupId == item.GroupId && other.Id < item.Id))
                .Select(item => item.GroupId is { } groupId && groups.TryGetValue(groupId, out var group)
                    ? $"{item.BetType}  {group.Input}  × {group.Units}"
                    : $"{item.BetType}  {item.Number}  × {item.Units}");
            var text = $"{ticket.SlipNo} · {ticket.Username}\n" +
                string.Join("\n", visibleLines) +
                $"\nTotal: {ticket.NetAmount:N0} Ks";
            System.Windows.Clipboard.SetText(text);
            Message = "စလစ်စာသားကို clipboard သို့ကူးပြီးပါပြီ — Telegram / Viber တွင် paste လုပ်ပြီးပို့နိုင်သည်";
        }
        catch (ApiException ex) { Message = ex.Message; }
    }

    [RelayCommand]
    async Task UngroupLineAsync(SlipLine? line)
    {
        if (line is null || SelectedSlip is null || !CanEdit || !line.IsGrouped) return;
        try
        {
            await _session.Api.PatchAsync<TicketDto>($"api/tickets/{SelectedSlip.Id}/items", new
            {
                items = new[] { new { id = line.Id, units = line.Units, ungroup = true } },
            });
            Message = "Group ကို အကွက်တစ်ကွက်ချင်း ခွဲပြီးပါပြီ";
            await LoadAsync();
        }
        catch (ApiException ex) { Message = ex.Message; }
    }
}
