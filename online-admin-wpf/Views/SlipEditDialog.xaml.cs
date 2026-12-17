using System.Windows;
using System.Windows.Controls;
using OnlineLotto.Wpf.ViewModels;

namespace OnlineLotto.Wpf.Views;

public sealed record SlipEditResult(SlipLine Line, string Number, int Units, decimal Discount);

public partial class SlipEditDialog : Window
{
    public SlipEditResult? Result { get; private set; }
    public SlipEditDialog(IEnumerable<SlipLine> lines, SlipLine? selected)
    {
        InitializeComponent();
        LineBox.ItemsSource = lines.ToList();
        LineBox.SelectedItem = selected ?? LineBox.Items.Cast<SlipLine>().FirstOrDefault();
    }
    void LineBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (LineBox.SelectedItem is not SlipLine line) return;
        NumberBox.Text = line.Number; UnitBox.Text = line.Units.ToString(); DiscountBox.Text = line.Discount.ToString();
    }
    void Save_Click(object sender, RoutedEventArgs e)
    {
        if (LineBox.SelectedItem is not SlipLine line || !int.TryParse(UnitBox.Text, out var units) || units < 0 || !decimal.TryParse(DiscountBox.Text, out var discount) || discount is < 0 or > 100 || string.IsNullOrWhiteSpace(NumberBox.Text))
        { MessageBox.Show(this, "Number, Unit (0 or more), Discount (0–100) ကို မှန်ကန်စွာထည့်ပါ", "စလစ် ပြင်ရန်"); return; }
        Result = new SlipEditResult(line, NumberBox.Text.Trim(), units, discount); DialogResult = true;
    }
    public static SlipEditResult? Ask(Window? owner, IEnumerable<SlipLine> lines, SlipLine? selected = null)
    {
        var d = new SlipEditDialog(lines, selected) { Owner = owner };
        return d.ShowDialog() == true ? d.Result : null;
    }
}
