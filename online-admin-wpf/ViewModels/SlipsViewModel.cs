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

public partial class SlipLine : ObservableObject
{
    public required TicketItemDto Source { get; init; }
    public int Id => Source.Id;
    public string BetType => Source.BetType;
    public bool IsGrouped => Source.GroupId is not null;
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
    public ObservableCollection<TicketSummaryDto> Slips { get; } = [];
    public ObservableCollection<SlipLine> Lines { get; } = [];

    [ObservableProperty] TermDto? _selectedTerm;
    [ObservableProperty] SlipStatus? _selectedStatus;
    [ObservableProperty] UserDto? _selectedPerson;
    [ObservableProperty] TicketSummaryDto? _selectedSlip;
    [ObservableProperty] SlipLine? _selectedLine;
    [ObservableProperty] string _detailTitle = "စလစ်တစ်ခုကို ရွေးပါ";
    [ObservableProperty] string? _message;
    [ObservableProperty] bool _busy;
    int _loadVersion;

    public bool CanEdit => _session.User.Role is "admin" or "master" && SelectedSlip?.CanManage == 1 && SelectedSlip.Status == "active";

    public SlipsViewModel(Session session)
    {
        _session = session;
        SelectedStatus = Statuses[0];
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

    partial void OnSelectedSlipChanged(TicketSummaryDto? value)
    {
        OnPropertyChanged(nameof(CanEdit));
        _ = LoadDetailAsync(value);
    }

    public void OpenSlip(TicketSummaryDto? slip)
    {
        if (SelectedSlip?.Id == slip?.Id) _ = LoadDetailAsync(slip);
        else SelectedSlip = slip;
    }

    async Task LoadDetailAsync(TicketSummaryDto? slip)
    {
        Lines.Clear();
        if (slip is null) { DetailTitle = "စလစ်တစ်ခုကို ရွေးပါ"; return; }
        try
        {
            var ticket = await _session.Api.GetAsync<TicketDto>($"api/tickets/{slip.Id}");
            if (SelectedSlip?.Id != slip.Id) return;
            DetailTitle = $"{ticket.SlipNo} · {ticket.Username} · {ticket.NetAmount:N0} Ks";
            foreach (var item in ticket.Items)
                Lines.Add(new SlipLine { Source = item, Number = item.Number, Units = item.Units, Discount = item.Discount });
        }
        catch (ApiException ex)
        {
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
            if (SelectedPerson is not null) q += $"&user_id={SelectedPerson.Id}";
            var rows = await _session.Api.GetAsync<List<TicketSummaryDto>>(q);
            if (loadVersion != _loadVersion) return;
            Slips.Clear();
            foreach (var row in rows) Slips.Add(row);
            SelectedSlip = Slips.FirstOrDefault();
        }
        catch (ApiException ex) { Message = ex.Message; }
        finally { Busy = false; }
    }

    [RelayCommand]
    async Task SaveLineAsync(SlipLine? line)
    {
        if (line is null || SelectedSlip is null || !CanEdit) return;
        var edit = SlipEditDialog.Ask(System.Windows.Application.Current.MainWindow, Lines, line);
        if (edit is null) return;
        await ApplyLineAsync(edit);
    }

    public async Task ApplyLineAsync(SlipEditResult edit)
    {
        if (SelectedSlip is null || !CanEdit) return;
        try
        {
            await _session.Api.PatchAsync<TicketDto>($"api/tickets/{SelectedSlip.Id}/items", new
            {
                items = new[] { new { id = edit.Line.Id, number = edit.Number, units = edit.Units, discount = edit.Discount } },
            });
            Message = "စလစ်လိုင်းကို ပြင်ပြီးပါပြီ";
            await LoadAsync();
        }
        catch (ApiException ex) { Message = ex.Message; }
    }

    [RelayCommand]
    async Task EditSlipAsync(TicketSummaryDto? slip)
    {
        if (slip is null || !( _session.User.Role is "admin" or "master")) return;
        SelectedSlip = slip;
        await LoadDetailAsync(slip);
        if (SelectedSlip?.Id != slip.Id || Lines.Count == 0) return;
        var edit = SlipEditDialog.Ask(System.Windows.Application.Current.MainWindow, Lines);
        if (edit is not null) await ApplyLineAsync(edit);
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
            await _session.Api.PostAsync<TicketDto>($"api/tickets/{SelectedSlip.Id}/cancel");
            Message = "စလစ်ကို ဖျက်ပြီး wallet သို့ refund ပြန်ပေးပြီးပါပြီ";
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
            var text = $"{ticket.SlipNo} · {ticket.Username}\n" +
                string.Join("\n", ticket.Items.Select(i => $"{i.BetType}  {i.Number}  × {i.Units}")) +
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
