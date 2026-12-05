#!/usr/bin/env python3
"""cost-report: token và chi phí của OpenCode (Dev, và Plan khi PLAN_ENGINE=opencode) theo provider/model.

  cost-report                               hôm nay, mọi provider
  cost-report --provider anthropic          chỉ key Claude API
  cost-report --since 7d --by day           7 ngày gần nhất, từng ngày
  cost-report --from "2026-12-05 10:30" --to "2026-12-05 11:15"   đúng một khoảng (vd một task)
  cost-report --provider anthropic --limit 5       cảnh báo (mã thoát 2) nếu tổng ước tính >= 5 USD

Đọc DB của OpenCode ở chế độ chỉ đọc (~/.local/share/opencode/opencode.db). Hai con số tiền:
  - "OpenCode ghi": cột cost mà OpenCode tự tính (có thể là 0 với gói thuê bao như ChatGPT).
  - "Ước tính": tính lại từ số token theo bảng giá niêm yết bên dưới (USD / 1 triệu token, lấy từ trang giá của Claude 05/12/2026).
Chỉ tính được model có trong bảng giá; model khác chỉ hiện số OpenCode ghi.
Nguồn thật để đối chiếu hóa đơn vẫn là Claude Console (Usage / Cost) của workspace.
"""
import argparse, collections, datetime as D, json, os, sqlite3, sys

# (input, output, cache_read, cache_write_5m) USD / MTok.  Haiku 5.5: bảng thứ hai áp cho prompt > 100k token.
PRICES = {
    "claude-haiku-5-5": (0.10, 0.50, 0.01, 0.125),
    "claude-sonnet-5-5": (2.0, 10.0, 0.10, 2.5),
    "claude-sonnet-5": (2.0, 10.0, 0.20, 2.5),
    "claude-opus-5-5": (4.0, 20.0, 0.20, 5.0),
    "gpt-6.2-sol": (2.0, 10.0, 0.10, 0.0),
    "gpt-6.2-astra": (8.0, 40.0, 0.40, 0.0),
    "gpt-5.6-sol": (5.0, 30.0, 0.50, 0.0),
    "gpt-5.6-terra": (2.0, 12.0, 0.20, 0.0),
    "gpt-5.6-luna": (0.20, 1.20, 0.02, 0.0),
}
HAIKU_LONG = (0.50, 2.50, 0.05, 0.625)


def price_of(model, prompt_tokens):
    if model == "claude-haiku-5-5" and prompt_tokens > 100_000: return HAIKU_LONG
    return PRICES.get(model)


def parse_when(s, end=False):
    now = D.datetime.now()
    if s in ("today", "hôm nay"): return now.replace(hour=0, minute=0, second=0, microsecond=0)
    if s and s[-1] in "dh" and s[:-1].isdigit():
        return now - (D.timedelta(days=int(s[:-1])) if s[-1] == "d" else D.timedelta(hours=int(s[:-1])))
    for f in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try: return D.datetime.strptime(s, f)
        except ValueError: pass
    sys.exit(f"Không hiểu thời gian: {s!r} (dùng today, 24h, 7d, 'YYYY-MM-DD HH:MM')")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", default=os.path.expanduser("~/.local/share/opencode/opencode.db"))
    ap.add_argument("--provider")
    ap.add_argument("--since", default="today")
    ap.add_argument("--from", dest="t_from")
    ap.add_argument("--to", dest="t_to")
    ap.add_argument("--by", choices=["total", "day", "hour"], default="total")
    ap.add_argument("--limit", type=float, help="USD: cảnh báo và thoát mã 2 nếu tổng ước tính >= giá trị này")
    a = ap.parse_args()
    if not os.path.exists(a.db): sys.exit(f"Không thấy {a.db}")
    lo = parse_when(a.t_from or a.since); hi = parse_when(a.t_to) if a.t_to else D.datetime.now() + D.timedelta(minutes=1)
    c = sqlite3.connect(f"file:{a.db}?mode=ro", uri=True)
    agg = collections.OrderedDict()
    for t, d in c.execute("select time_created,data from message order by time_created"):
        w = D.datetime.fromtimestamp(t / 1000)
        if not (lo <= w < hi): continue
        try: j = json.loads(d)
        except ValueError: continue
        if j.get("role") != "assistant": continue
        prov, model = j.get("providerID") or "?", j.get("modelID") or "?"
        if a.provider and prov != a.provider: continue
        tk = j.get("tokens") or {}; ca = tk.get("cache") or {}
        i, o = tk.get("input", 0) or 0, (tk.get("output", 0) or 0) + (tk.get("reasoning", 0) or 0)
        cr, cw = ca.get("read", 0) or 0, ca.get("write", 0) or 0
        pr = price_of(model, i + cr + cw)
        est = (i * pr[0] + o * pr[1] + cr * pr[2] + cw * pr[3]) / 1e6 if pr else None
        bucket = "" if a.by == "total" else w.strftime("%Y-%m-%d" if a.by == "day" else "%Y-%m-%d %H:00")
        x = agg.setdefault((bucket, prov, model), dict(n=0, i=0, o=0, cr=0, cw=0, db=0.0, est=0.0, known=True))
        x["n"] += 1; x["i"] += i; x["o"] += o; x["cr"] += cr; x["cw"] += cw; x["db"] += j.get("cost") or 0
        if est is None: x["known"] = False
        else: x["est"] += est
    if not agg: print("Không có lượt gọi nào trong khoảng này."); return
    print(f"Khoảng: {lo:%Y-%m-%d %H:%M} → {hi:%Y-%m-%d %H:%M}" + (f" · provider={a.provider}" if a.provider else ""))
    print(f"{'':16}{'model':<32}{'lượt':>5}{'input':>9}{'cache đọc':>11}{'cache ghi':>10}{'output':>8}{'OpenCode ghi':>14}{'Ước tính':>10}")
    tot_est = tot_db = 0.0
    for (b, prov, model), x in agg.items():
        tot_est += x["est"]; tot_db += x["db"]
        est = f"${x['est']:.2f}" if x["known"] else "n/a"
        print(f"{b:<16}{(prov + '/' + model):<32}{x['n']:>5}{x['i'] / 1000:>8.0f}k{x['cr'] / 1000:>10.0f}k{x['cw'] / 1000:>9.0f}k{x['o'] / 1000:>7.0f}k{'$%.2f' % x['db']:>14}{est:>10}")
    print(f"{'TỔNG':<48}{'':>43}{'$%.2f' % tot_db:>14}{'$%.2f' % tot_est:>10}")
    if a.limit is not None and max(tot_est, tot_db) >= a.limit:
        print(f"\n⚠️  CHẠM NGƯỠNG: {max(tot_est, tot_db):.2f} USD >= {a.limit:.2f} USD. Cân nhắc: model-profile use openai"); sys.exit(2)


if __name__ == "__main__":
    main()
