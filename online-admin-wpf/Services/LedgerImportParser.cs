using System.Globalization;
using System.Text.RegularExpressions;

namespace OnlineLotto.Wpf.Services;

public static class LedgerImportParser
{
    public static List<(string Number, int Units)> Parse(string text, int digits)
    {
        var result = new List<(string, int)>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var cell = new Regex(@"^\s*(\d{2,3})\s*-\s*([\d,]+)\s*$");
        var lineNumber = 0;
        foreach (var rawLine in text.Replace("\r", "").Split('\n'))
        {
            lineNumber++;
            // Telegram's copied messages can start with "[date time] sender: " on a data line.
            var line = Regex.Replace(rawLine, @"^\s*\[[^\]\r\n]+\]\s+[^:\r\n]+:\s*", "");
            var parts = line.Split('|');
            var looksLikeRow = parts.Any(p => Regex.IsMatch(p, @"^\s*\d{2,3}\s*-"));
            if (!looksLikeRow) continue; // headers, totals, separators and Telegram Page-N footers
            foreach (var part in parts)
            {
                var match = cell.Match(part);
                if (!match.Success) throw new FormatException($"Line {lineNumber}: ledger အချက်အလက် မမှန်ပါ။");
                var number = match.Groups[1].Value;
                if (number.Length != digits) throw new FormatException($"Line {lineNumber}: {digits} လုံး ledger ကိုသာ ထည့်ပါ။");
                if (!seen.Add(number)) throw new FormatException($"Line {lineNumber}: {number} ထပ်နေပါသည်။");
                var amount = match.Groups[2].Value.Replace(",", "");
                if (!int.TryParse(amount, NumberStyles.None, CultureInfo.InvariantCulture, out var units))
                    throw new FormatException($"Line {lineNumber}: ယူနစ် မမှန်ပါ။");
                if (units > 0) result.Add((number, units));
            }
        }
        if (seen.Count == 0) throw new FormatException("Ledger ဂဏန်းစာရင်း မတွေ့ပါ။");
        if (result.Count == 0) throw new FormatException("ယူနစ်ရှိသော ဂဏန်း မတွေ့ပါ။");
        return result;
    }
}
