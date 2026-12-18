using System.Text.Json;
using System.Text.Json.Serialization;

namespace OnlineLotto.Wpf.Services;

public sealed class LoginResponse
{
    public string Token { get; set; } = "";
    public UserDto User { get; set; } = new();
}

public sealed class UserDto
{
    public int Id { get; set; }
    public string Username { get; set; } = "";
    public string? Name { get; set; }
    public string Role { get; set; } = "";
    public decimal Balance { get; set; }
    public int Unlimited { get; set; }
    public int Dealer { get; set; }
    public int PrizeSetId { get; set; }
    public int SaleOver { get; set; }
    public string Status { get; set; } = "active";
    public string? Phone { get; set; }
    public string? LedgerRecipients { get; set; }
    public string DisplayName => string.IsNullOrWhiteSpace(Name) ? Username : $"{Username} — {Name}";
}

public sealed class BetTypeDto
{
    public int Id { get; set; }
    public string Code { get; set; } = "";
    public string Description { get; set; } = "";
    public int Digits { get; set; }
    public int IsActive { get; set; }
}

public sealed class MetaDto
{
    public List<BetTypeDto> BetTypes { get; set; } = [];
}

public sealed class FolderDto
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public int TermCount { get; set; }
    public int AutoTerms { get; set; }
    public bool CanManage { get; set; }
    public string? CreatedAt { get; set; }
}

public sealed class TermDto
{
    public int Id { get; set; }
    public string Description { get; set; } = "";
    public string Game { get; set; } = "";
    public string Status { get; set; } = "";
    public decimal UnitPrice { get; set; }
    public string? OpenAt { get; set; }
    public string? CloseAt { get; set; }
    public string? DrawAt { get; set; }
    public int? FolderId { get; set; }
    public string? FolderName { get; set; }
    public bool CanManage { get; set; }
    public List<TermLimitDto> Limits { get; set; } = [];
    public List<TermResultDto> Results { get; set; } = [];
}

public sealed class TermResultDto
{
    public int Slot { get; set; }
    public string Value { get; set; } = "";
    public string? Label { get; set; }
}

public sealed class TermLimitDto
{
    public int BetTypeId { get; set; }
    public decimal MaxUnits { get; set; }
}

public sealed class TicketEntry
{
    public int BetTypeId { get; set; }
    public string Input { get; set; } = "";
    public List<string> Numbers { get; set; } = [];
    public int Units { get; set; }
}

public sealed class PlaceTicketRequest
{
    public int TermId { get; set; }
    public int UserId { get; set; }
    public bool SaveOver { get; set; }
    public List<TicketEntry> Entries { get; set; } = [];
}

public sealed class SlipNoDto
{
    public string SlipNo { get; set; } = "";
}

public sealed class ExposureDto
{
    public int BetTypeId { get; set; }
    public string Number { get; set; } = "";
    public decimal Units { get; set; }
}

public sealed class OverviewDto
{
    public List<RoleStatDto> Accounts { get; set; } = [];
    public List<StatusCountDto> Terms { get; set; } = [];
    public TodayDto Today { get; set; } = new();
}

public sealed class RoleStatDto
{
    public string Role { get; set; } = "";
    public int Count { get; set; }
    public int Active { get; set; }
    public decimal Balance { get; set; }
}

public sealed class StatusCountDto
{
    public string Status { get; set; } = "";
    public int Count { get; set; }
}

public sealed class TodayDto
{
    public int Tickets { get; set; }
    public decimal Sales { get; set; }
}

public sealed class SlipCancelDto
{
    public int Id { get; set; }
    public string CreatedAt { get; set; } = "";
    public string Username { get; set; } = "";
    public string SlipNo { get; set; } = "";
    public string TermDescription { get; set; } = "";
    public decimal NetAmount { get; set; }
}

// Ticket data used by the desktop စလစ်များ tab.
public class TicketSummaryDto
{
    public int Id { get; set; }
    public int TermId { get; set; }
    public int UserId { get; set; }
    public string SlipNo { get; set; } = "";
    public string Kind { get; set; } = "sale";
    // အရောင်း and အဝယ် share the slip book; the list names which one a row is.
    public string KindLabel => Kind == "purchase" ? "အဝယ်" : "အရောင်း";
    public string Username { get; set; } = "";
    public string? UserName { get; set; }
    public decimal UserBalance { get; set; }
    public string? AgentUsername { get; set; }
    public string TermDescription { get; set; } = "";
    public string Status { get; set; } = "";
    public decimal GrossAmount { get; set; }
    public decimal DiscountAmount { get; set; }
    public decimal NetAmount { get; set; }
    public decimal WinAmount { get; set; }
    public int TotalUnits { get; set; }
    public int PrintCount { get; set; }
    public string? ClientIp { get; set; }
    // The list endpoint returns 0/1; the detail endpoint returns true/false.
    [JsonConverter(typeof(FlexibleIntJsonConverter))]
    public int CanManage { get; set; }
    public string? CreatedAt { get; set; }
}

public sealed class TicketItemDto
{
    public int Id { get; set; }
    public int BetTypeId { get; set; }
    public string BetType { get; set; } = "";
    public string Number { get; set; } = "";
    public int Units { get; set; }
    public decimal Discount { get; set; }
    public int? GroupId { get; set; }
}

public sealed class TicketGroupDto
{
    public int Id { get; set; }
    public string Input { get; set; } = "";
    public int BetTypeId { get; set; }
    public int Units { get; set; }
}

public sealed class TicketDto : TicketSummaryDto
{
    public decimal UnitPrice { get; set; }
    public List<TicketItemDto> Items { get; set; } = [];
    public List<TicketGroupDto> Groups { get; set; } = [];
}

public sealed class FlexibleIntJsonConverter : JsonConverter<int>
{
    public override int Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) => reader.TokenType switch
    {
        JsonTokenType.True => 1,
        JsonTokenType.False => 0,
        JsonTokenType.Number when reader.TryGetInt32(out var number) => number,
        JsonTokenType.String when int.TryParse(reader.GetString(), out var integerText) => integerText,
        JsonTokenType.String when bool.TryParse(reader.GetString(), out var boolText) => boolText ? 1 : 0,
        _ => throw new JsonException("Expected a boolean or integer."),
    };

    public override void Write(Utf8JsonWriter writer, int value, JsonSerializerOptions options) => writer.WriteNumberValue(value);
}

public sealed class ErrorBody
{
    public string? Error { get; set; }
}

public sealed class CommissionUserDto
{
    public int Id { get; set; }
    public string Username { get; set; } = "";
    public string? Name { get; set; }
    public string Role { get; set; } = "";
    public string Status { get; set; } = "";
    public Dictionary<string, decimal> Discounts { get; set; } = [];
}

public sealed class CommissionSaveRow
{
    public int UserId { get; set; }
    public int BetTypeId { get; set; }
    public decimal Discount { get; set; }
}

public sealed class TermTemplateDto
{
    public string Name { get; set; } = "";
    public string Game { get; set; } = "2D";
    public int UnitPrice { get; set; } = 1;
    public int UnitBreak { get; set; } = 1;
    public string Open { get; set; } = "09:30";
    public string Close { get; set; } = "11:59";
    public string Draw { get; set; } = "12:02";
}

public sealed class CompanySettingsDto
{
    public string CompanyName { get; set; } = "";
}

public sealed class PrizeRateDto
{
    public int BetTypeId { get; set; }
    public decimal Multiplier { get; set; }
    public decimal Discount { get; set; }
    // အဝယ်: the odds a dealer on this set is bought back at.  0 = this set names none of its own,
    // and the server falls back to the Default set (see routes/terms.js purchaseView).
    public decimal BuyMultiplier { get; set; }
}

public sealed class PrizeSetDto
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public int TwodMultiplier { get; set; }
    public int UserCount { get; set; }
    public bool CanManage { get; set; }
    public List<PrizeRateDto> Rates { get; set; } = [];
}

public sealed class SummaryRowDto
{
    public int Id { get; set; }
    public string Username { get; set; } = "";
    public string? Name { get; set; }
    public int Tickets { get; set; }
    public decimal Gross { get; set; }
    public decimal Discount { get; set; }
    public decimal Net { get; set; }
    public decimal Payout { get; set; }
    // အဝယ် beside the sale figures, already turned positive by the server: what the house paid
    // this account for a lay-off, and what a winning lay-off line brought back.  Profit is the
    // one figure that spans both sides.
    public int BuyTickets { get; set; }
    public decimal BuyGross { get; set; }
    public decimal BuyCommission { get; set; }
    public decimal BuyPaid { get; set; }
    public decimal BuyCollected { get; set; }
    public decimal Profit { get; set; }
}

public sealed class PayoutRowDto
{
    public int UserId { get; set; }
    public string Username { get; set; } = "";
    public string? UserName { get; set; }
    public string SlipNo { get; set; } = "";
    public string Kind { get; set; } = "sale";
    public string BetType { get; set; } = "";
    public string Number { get; set; } = "";
    public int Units { get; set; }
    public decimal Multiplier { get; set; }
    public decimal WinAmount { get; set; }
    // On an အဝယ် row the units and the amount are negative - the house collects rather than pays.
    // Shown plain, with the direction in its own column.
    public string KindLabel => Kind == "purchase" ? "အဝယ်" : "အရောင်း";
    public int UnitsShown => Math.Abs(Units);
    public decimal AmountShown => Math.Abs(WinAmount);
}

public sealed class PurchaseItem
{
    public int BetTypeId { get; set; }
    public string Number { get; set; } = "";
    public int Units { get; set; }
}

public sealed class PurchaseRequest
{
    public List<PurchaseItem> Items { get; set; } = [];
    public int DealerId { get; set; }
    public string? Note { get; set; }
}
