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
        // The upper table's edit icon deliberately has no command parameter in its compact
        // template.  Catch it here and open the same modal editor used by a detail-line edit.
        AddHandler(Button.ClickEvent, new RoutedEventHandler(ActionButton_Click), true);
    }

    void ActionButton_Click(object sender, RoutedEventArgs e)
    {
        if (DataContext is not SlipsViewModel vm || e.OriginalSource is not Button { ToolTip: "Edit", DataContext: TicketSummaryDto slip }) return;
        if (vm.EditSlipCommand.CanExecute(slip)) vm.EditSlipCommand.Execute(slip);
        e.Handled = true;
    }

    void SlipList_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (DataContext is SlipsViewModel vm && sender is ListView { SelectedItem: TicketSummaryDto slip })
            vm.OpenSlip(slip);
    }
}
