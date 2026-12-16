import { canvasPng, fittedText, imageCanvas } from "./image-export";
import { formatChartTime } from "./chart-data";
import { formatUsd } from "./format";
import { revenueDate, revenueLines, type RevenueChart } from "./revenue-history";

export async function renderRevenueCard(charts: { cumulative: RevenueChart; annualized: RevenueChart }, stale: boolean) {
  const { canvas, ctx } = await imageCanvas(1600, 900);
  const { range } = charts.cumulative;
  const ink = "#252922", muted = "#666b5f";
  ctx.fillStyle = "#f5f2e9";
  ctx.fillRect(0, 0, 1600, 900);
  ctx.fillStyle = ink;
  fittedText(ctx, "paperclub.", 74, 87, 450, 40, 700);
  ctx.textAlign = "right";
  ctx.fillStyle = muted;
  fittedText(ctx, (stale ? "Last available · " : "") + formatChartTime(range.to), 1526, 84, 850, 25);
  ctx.textAlign = "left";
  ctx.fillStyle = ink;
  fittedText(ctx, "PAPER staking rewards", 74, 194, 1400, 74, 650);
  for (const [index, chart] of [charts.cumulative, charts.annualized].entries()) {
    const x = 74 + index * 740;
    const accent = index ? "#755492" : "#426745";
    const lines = revenueLines(chart, 608, 204);
    ctx.fillStyle = index ? "#f8f5fa" : "#f1f6eb";
    ctx.beginPath();
    ctx.roundRect(x, 246, 712, 480, 18);
    ctx.fill();
    ctx.strokeStyle = accent + "44";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = ink;
    fittedText(ctx, index ? "Annualized · USDC / year" : "Total allocated · USDC", x + 42, 316, 630, 32);
    ctx.fillStyle = accent;
    fittedText(ctx, formatUsd(chart.points.at(-1)?.value, true), x + 40, 420, 628, 98, 650);
    ctx.save();
    ctx.translate(x + 52, 456);
    ctx.lineWidth = 6;
    ctx.lineJoin = "round";
    ctx.strokeStyle = accent;
    const fill = ctx.createLinearGradient(0, 0, 0, 214);
    fill.addColorStop(0, accent + "45");
    fill.addColorStop(1, accent + "00");
    for (const line of lines) {
      ctx.beginPath();
      line.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
      ctx.stroke();
      const last = line.at(-1)!;
      ctx.lineTo(last.x, 214);
      ctx.lineTo(line[0].x, 214);
      ctx.fillStyle = fill;
      ctx.fill();
      if (line.length === 1 || line === lines.at(-1)) {
        ctx.beginPath();
        ctx.arc(last.x, last.y, 8, 0, Math.PI * 2);
        ctx.fillStyle = accent;
        ctx.fill();
      }
    }
    ctx.restore();
    ctx.fillStyle = muted;
    const start = chart.points.find(p => p.value !== null)?.value;
    fittedText(ctx, `${revenueDate.format(range.from)}  ·  ${formatUsd(start, true)}`, x + 42, 699, 380, 23);
    ctx.textAlign = "right";
    fittedText(ctx, revenueDate.format(range.to), x + 670, 699, 270, 23);
    ctx.textAlign = "left";
  }
  ctx.fillStyle = ink;
  fittedText(ctx, "USDC allocated to all PAPER stakers, including unclaimed rewards.", 74, 796, 1400, 29, 550);
  ctx.fillStyle = muted;
  fittedText(ctx, "Annualized from trading launch · Historical run rate across all stakers", 74, 843, 1140, 24);
  ctx.textAlign = "right";
  fittedText(ctx, "papertrade.club", 1526, 843, 300, 25, 650);
  return canvasPng(canvas);
}
