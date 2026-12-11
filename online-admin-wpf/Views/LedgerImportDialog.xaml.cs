using System.IO;
using System.Windows;
using Microsoft.Win32;
using OnlineLotto.Wpf.Services;

namespace OnlineLotto.Wpf.Views;

public partial class LedgerImportDialog : Window
{
    readonly int _digits;
    bool _unitToMoney = true;
    public List<(string Number, int Units)> Rows { get; private set; } = [];

    public LedgerImportDialog(int digits)
    {
        InitializeComponent();
        _digits = digits;
        Loaded += (_, _) => LedgerText.Focus();
    }

    void OpenFiles_Click(object sender, RoutedEventArgs e)
    {
        var picker = new OpenFileDialog { Filter = "Text files (*.txt)|*.txt|All files (*.*)|*.*", Multiselect = true };
        if (picker.ShowDialog(this) != true) return;
        try
        {
            var contents = picker.FileNames.Select(File.ReadAllText).ToArray();
            LedgerText.Text = string.Join(Environment.NewLine, new[] { LedgerText.Text }.Concat(contents).Where(s => !string.IsNullOrWhiteSpace(s)));
            LedgerText.CaretIndex = LedgerText.Text.Length;
            ErrorText.Text = "";
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            ErrorText.Text = ex.Message;
        }
    }

    void Import_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            var rows = LedgerImportParser.Parse(LedgerText.Text, _digits);
            if (ChangeUnit.IsChecked == true)
            {
                if (!int.TryParse(UnitToChange.Text.Trim(), out var factor) || factor <= 0)
                    throw new FormatException("Unit to change တွင် 1 နှင့်အထက် ကိန်းပြည့် ထည့်ပါ။");
                var converted = new List<(string Number, int Units)>();
                foreach (var (number, units) in rows)
                {
                    if (!_unitToMoney && units % factor != 0)
                        throw new FormatException($"{number}: {units} ကို {factor} ဖြင့် စား၍ ကိန်းပြည့်မရပါ။");
                    var value = _unitToMoney ? (long)units * factor : units / factor;
                    if (value > int.MaxValue) throw new FormatException($"{number}: ပြောင်းလဲပြီး ယူနစ် များလွန်းပါသည်။");
                    converted.Add((number, (int)value));
                }
                rows = converted;
            }
            Rows = rows;
            DialogResult = true;
        }
        catch (FormatException ex) { ErrorText.Text = ex.Message; }
    }

    void Direction_Click(object sender, RoutedEventArgs e)
    {
        _unitToMoney = !_unitToMoney;
        DirectionText.Text = _unitToMoney ? "Unit → ငွေ" : "ငွေ → Unit";
    }

    void UnitToChange_TextChanged(object sender, System.Windows.Controls.TextChangedEventArgs e)
    {
        if (ChangeUnit != null) ChangeUnit.Content = $"{UnitToChange.Text} unit change";
    }

    void ChangeUnit_Unchecked(object sender, RoutedEventArgs e) => UnitToChange.Focus();
}
