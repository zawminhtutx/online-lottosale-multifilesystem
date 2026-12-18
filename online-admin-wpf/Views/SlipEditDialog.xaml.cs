using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using OnlineLotto.Wpf.ViewModels;

namespace OnlineLotto.Wpf.Views;

public sealed record SlipEditResult(SlipLine Line, string Number, int Units, decimal Discount, bool Ungroup = false);

public partial class SlipEditDialog : Window
{
    public SlipEditResult? Result { get; private set; }
    readonly SlipLine _line;

    public SlipEditDialog(SlipLine line)
    {
        InitializeComponent();
        _line = line;
        TypeText.Text = line.BetType;
        NumberBox.Text = line.Number;
        UnitBox.Text = line.Units.ToString();
        DiscountBox.Text = line.Discount.ToString();
        NumberBox.IsReadOnly = line.IsGrouped;
        NumberBox.IsEnabled = !line.IsGrouped;
        if (line.IsGrouped) { GroupHint.Visibility = Visibility.Visible; UngroupButton.Visibility = Visibility.Visible; }
        // A Buy slip's "discount" is the dealer's commission (discount2), not a selling discount,
        // and its units are entered as the plain count bought.
        if (line.IsBuy)
        {
            Title = "အဝယ်စလစ် item ပြင်ရန်";
            DiscountCaption.Text = "ကော်မရှင် %";
            BuyHint.Visibility = Visibility.Visible;
        }
        Loaded += (_, _) => (line.IsGrouped ? UnitBox : NumberBox).Focus();
    }

    bool TryRead(out int units, out decimal discount)
    {
        units = 0; discount = 0;
        if (!int.TryParse(UnitBox.Text, out units) || units < 0 || (_line.IsGrouped && units == 0) || !decimal.TryParse(DiscountBox.Text, out discount) || discount is < 0 or > 100 || string.IsNullOrWhiteSpace(NumberBox.Text))
        { MessageBox.Show(this, "Number, Unit (0 or more), Discount (0–100) ကို မှန်ကန်စွာထည့်ပါ", "စလစ် item ပြင်ရန်"); return false; }
        return true;
    }
    void Save_Click(object sender, RoutedEventArgs e)
    {
        if (!TryRead(out var units, out var discount)) return;
        Result = new SlipEditResult(_line, NumberBox.Text.Trim(), units, discount); DialogResult = true;
    }
    void Ungroup_Click(object sender, RoutedEventArgs e)
    {
        Result = new SlipEditResult(_line, _line.Number, _line.Units, _line.Discount, Ungroup: true); DialogResult = true;
    }
    void NumberBox_KeyDown(object sender, KeyEventArgs e) { if (e.Key == Key.Enter) { UnitBox.Focus(); e.Handled = true; } }
    void UnitBox_KeyDown(object sender, KeyEventArgs e) { if (e.Key == Key.Enter) { DiscountBox.Focus(); e.Handled = true; } }
    void DiscountBox_KeyDown(object sender, KeyEventArgs e) { if (e.Key == Key.Enter) { SaveButton.Focus(); e.Handled = true; } }
    public static SlipEditResult? Ask(Window? owner, SlipLine line)
    {
        var d = new SlipEditDialog(line) { Owner = owner };
        return d.ShowDialog() == true ? d.Result : null;
    }
}
