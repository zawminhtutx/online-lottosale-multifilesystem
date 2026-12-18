using System.Windows;
using System.Windows.Input;
using System.Windows.Threading;
using OnlineLotto.Wpf.Services;
using OnlineLotto.Wpf.ViewModels;

namespace OnlineLotto.Wpf.Views;

public partial class MainWindow : Window
{
    readonly Session _session;
    readonly DispatcherTimer _clock = new() { Interval = TimeSpan.FromSeconds(1) };

    public MainWindow(Session session)
    {
        InitializeComponent();
        _session = session;
        ServerText.Text = session.ServerUrl.Replace("https://", "").Replace("http://", "");
        UserText.Text = $"{session.User.Username}  Logout";
        LedgerEmailButton.Visibility = session.IsMaster ? Visibility.Visible : Visibility.Collapsed;
        StatusText.Text = session.Folder is { } f ? $"{session.User.Role} · {f.Name}" : session.User.Role;
        BuyTab.Visibility = session.IsBook ? Visibility.Visible : Visibility.Collapsed;
        ReportsTab.Visibility = session.IsUpline ? Visibility.Visible : Visibility.Collapsed;
        SetSalesTabsEnabled();
        _clock.Tick += (_, _) => ClockText.Text = DateTime.Now.ToString("dd/MM/yyyy hh:mm:ss tt");
        _clock.Start();
        _session.WorkspaceChanged += () => Dispatcher.BeginInvoke(SetSalesTabsEnabled);
        Loaded += OnLoaded;
        PreviewKeyDown += (_, e) =>
        {
            if (e.Key == Key.F1) { Tabs.SelectedItem = SaleTab; e.Handled = true; }
        };
        Closed += (_, _) =>
        {
            _clock.Stop();
            // ShutdownMode is OnExplicitShutdown, so the last window has to end the app itself.
            // Logout shows the next dashboard before closing this one, and closing it must not
            // take that new window with it - which is what shut the app down after a logout.
            if (!Application.Current.Windows.OfType<MainWindow>().Any(w => w != this))
                Application.Current.Shutdown();
        };
    }

    DashboardViewModel? _dash;
    SaleViewModel? _sale;
    SaleViewModel? _buy;
    ReportsViewModel? _reports;
    SlipsViewModel? _slips;

    async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            _dash = new DashboardViewModel(_session);
            _dash.SwitchFileRequested += SwitchFile;
            _dash.ToolRequested += OpenTool;
            DashScreen.DataContext = _dash;
            _dash.ShowCachedTerms();
            _sale = new SaleViewModel(_session);
            SaleScreen.Attach(_sale);
            _buy = new SaleViewModel(_session, buy: true);
            BuyScreen.Attach(_buy);
            _reports = new ReportsViewModel(_session);
            ReportsScreen.Attach(_reports);
            _reports.BindTerms();
            _slips = new SlipsViewModel(_session);
            SlipsScreen.DataContext = _slips;
            await _slips.BindPeopleAsync();
            var dashLoad = _dash.LoadCommand.ExecuteAsync(null);
            var saleLoad = _sale.LoadAsync();
            var buyLoad = _session.IsBook ? _buy.LoadAsync() : Task.CompletedTask;
            await Task.WhenAll(dashLoad, saleLoad, buyLoad);
            SetSalesTabsEnabled();
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, ex.Message, "Lotto Admin", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    void Tabs_SelectionChanged(object sender, System.Windows.Controls.SelectionChangedEventArgs e)
    {
        // SelectionChanged bubbles from ComboBoxes inside a tab.  Only react when the top-level
        // tab itself changes; otherwise choosing a report term immediately resets that choice.
        if (!IsLoaded || !ReferenceEquals(e.Source, Tabs)) return;
        // IsEnabled covers mouse selection; this guard also covers a keyboard/programmatic tab
        // change while the opened file has no open (active) term.
        if (_session.ActiveTerm is null && (Tabs.SelectedItem == SaleTab || Tabs.SelectedItem == BuyTab))
        {
            Tabs.SelectedIndex = 0;
            return;
        }
        if (Tabs.SelectedItem == SaleTab) SaleScreen.FocusCustomerOnShow();
        if (Tabs.SelectedItem == ReportsTab) _reports?.BindTerms();
        if (Tabs.SelectedItem == SlipsTab) { _slips?.BindTerms(); _slips?.LoadCommand.Execute(null); }
    }

    async void SwitchFile()
    {
        if (!OpenFileWindow.Ask(this, _session)) return;
        await AfterWorkspaceChangeAsync();
    }

    async Task AfterWorkspaceChangeAsync()
    {
        StatusText.Text = _session.Folder is { } f ? $"{_session.User.Role} · {f.Name}" : _session.User.Role;
        _dash?.ShowCachedTerms();
        _reports?.BindTerms();
        _slips?.BindTerms();
        SetSalesTabsEnabled();
        if (_session.ActiveTerm is null && (Tabs.SelectedItem == SaleTab || Tabs.SelectedItem == BuyTab))
            Tabs.SelectedIndex = 0;
        var dashLoad = _dash?.LoadCommand.ExecuteAsync(null) ?? Task.CompletedTask;
        var saleLoad = _sale?.LoadAsync() ?? Task.CompletedTask;
        var buyLoad = _session.IsBook && _buy is not null ? _buy.LoadAsync() : Task.CompletedTask;
        await Task.WhenAll(dashLoad, saleLoad, buyLoad);
    }

    void SetSalesTabsEnabled()
    {
        var hasActiveTerm = _session.ActiveTerm is not null;
        SaleTab.IsEnabled = hasActiveTerm;
        BuyTab.IsEnabled = hasActiveTerm;
        SaleTab.ToolTip = hasActiveTerm ? null : "Active term မရှိသေးပါ";
        BuyTab.ToolTip = hasActiveTerm ? null : "Active term မရှိသေးပါ";
    }

    async void OpenTool(string key)
    {
        try
        {
            switch (key)
            {
                case "terms":
                    TermsWindow.ShowList(this, _session);
                    await AfterWorkspaceChangeAsync();
                    break;
                case "bettors":
                    UsersWindow.ShowList(this, _session);
                    break;
                case "commission":
                    CommissionWindow.ShowList(this, _session);
                    break;
                case "winnumbers":
                    WinNumbersWindow.ShowList(this, _session);
                    break;
                case "prizes":
                    PrizeSetsWindow.ShowList(this, _session);
                    break;
                case "newfile":
                    await CreateFolderAsync();
                    break;
                case "settings":
                    SettingsWindow.Show(this, _session);
                    break;
            }
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, ex.Message, "Lotto Admin");
        }
    }

    async void LedgerEmailButton_Click(object sender, RoutedEventArgs e)
    {
        var recipients = LedgerEmailDialog.Ask(this, _session.User.LedgerRecipients);
        if (recipients is null) return;
        try
        {
            _session.User = await _session.Api.PatchAsync<UserDto>($"api/users/{_session.User.Id}", new { ledger_recipients = recipients });
            MessageBox.Show(this, "Ledger email list ကို သိမ်းပြီးပါပြီ", "Ledger Email");
        }
        catch (ApiException ex) { MessageBox.Show(this, ex.Message, "Ledger Email", MessageBoxButton.OK, MessageBoxImage.Error); }
    }

    async Task CreateFolderAsync()
    {
        List<TermTemplateDto> templates = [];
        try { templates = await _session.Api.GetAsync<List<TermTemplateDto>>("api/term-folders/templates"); }
        catch (ApiException) { /* no templates, name-only folder */ }
        var req = NewFolderDialog.Ask(this, templates);
        if (req is null) return;
        var folder = await _session.Api.PostAsync<FolderDto>("api/term-folders",
            req.AutoTerms && req.From is { } from && req.To is { } to
                ? (object)new
                {
                    name = req.Name,
                    date = from.ToString("yyyy-MM-dd"),
                    date_to = to.ToString("yyyy-MM-dd"),
                    tz = UtcOffset(),
                    auto_terms = true,
                }
                : new { name = req.Name, auto_terms = false });
        var terms = await _session.Api.GetAsync<List<TermDto>>($"api/terms?folder_id={folder.Id}");
        _session.OpenFolder(folder, terms);
        await AfterWorkspaceChangeAsync();
        var made = folder.AutoTerms;
        MessageBox.Show(this,
            made > 0 ? $"ဖိုင်ဆောက်ပြီးပါပြီ · အပါတ်စဥ် {made} ခု" : "ဖိုင်ဆောက်ပြီးပါပြီ",
            "Lotto Admin");
    }

    static string UtcOffset()
    {
        var m = (int)DateTimeOffset.Now.Offset.TotalMinutes;
        var sign = m < 0 ? '-' : '+';
        m = Math.Abs(m);
        return $"{sign}{m / 60:00}:{m % 60:00}";
    }

    void LogoutButton_Click(object sender, RoutedEventArgs e)
    {
        if (MessageBox.Show("Logout လုပ်မလား?", "Lotto Admin", MessageBoxButton.YesNo, MessageBoxImage.Question) != MessageBoxResult.Yes)
            return;
        var login = new LoginWindow(AppSettings.Load());
        Hide();
        if (login.ShowDialog() == true && login.Session is not null
            && (!login.Session.NeedsFolder || OpenFileWindow.Ask(this, login.Session)))
        {
            var next = new MainWindow(login.Session);
            next.Show();
            Close();
        }
        else Application.Current.Shutdown();
    }
}
