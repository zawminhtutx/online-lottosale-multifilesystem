using System.Windows.Controls;
using System.Windows;
using OnlineLotto.Wpf.Services;
using OnlineLotto.Wpf.ViewModels;

namespace OnlineLotto.Wpf.Views;

public partial class SlipsView : UserControl
{
    public SlipsView()
    {
        InitializeComponent();
    }

    async void SlipList_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (DataContext is SlipsViewModel vm && sender is ListView { SelectedItem: TicketSummaryDto slip })
            await vm.OpenSlipAsync(slip);
    }

    async void EditLine_Click(object sender, RoutedEventArgs e)
    {
        if (DataContext is SlipsViewModel vm && sender is Button { DataContext: SlipLine line })
            await vm.OpenLineEditAsync(line);
        e.Handled = true;
    }
}
