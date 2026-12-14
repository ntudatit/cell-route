import { useEffect, useState } from "react";
import { ArrowRight, RefreshCw, UsersRound } from "lucide-react";
import type { CoordinatorApi, PublicCircle } from "./api";
import { totalText } from "./model";
import type { Locale } from "./i18n";

type Page = { items: PublicCircle[]; next: number | null };

export function availability(circle: PublicCircle, vi: boolean) {
  if (circle.status === "closed") return vi ? "Đã kết thúc" : "Closed";
  if (circle.status === "active") return vi ? "Đang hoạt động" : "In progress";
  if (circle.approved >= circle.params.n) return vi ? "Đã đủ người" : "Full";
  return vi ? "Đang nhận thành viên" : "Open to join";
}

export function cadence(period: number, vi: boolean) {
  if (period === 86400) return vi ? "Hằng ngày" : "Daily";
  if (period === 604800) return vi ? "Hằng tuần" : "Weekly";
  if (period % 86400 === 0)
    return vi
      ? "Mỗi " + period / 86400 + " ngày"
      : "Every " + period / 86400 + " days";
  return vi ? "Mỗi " + period + " giây" : "Every " + period + " seconds";
}

export function Directory({
  api,
  locale,
  navigate,
}: {
  api: CoordinatorApi;
  locale: Locale;
  navigate(path: string): void;
}) {
  const vi = locale === "vi";
  const [pages, setPages] = useState<number[]>([]);
  const [revision, reload] = useState(0);
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState(false);
  const before = pages.at(-1);
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    setData(null);
    api
      .call<Page>(
        "/public-circles" + (before ? "?before=" + before : ""),
        null,
        undefined,
        controller.signal,
      )
      .then((page) => {
        if (!Array.isArray(page.items))
          throw new Error("Directory unavailable");
        if (!controller.signal.aborted) setData(page);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [api, before, revision]);

  return (
    <section className="directory" aria-labelledby="directory-title">
      <div className="directory-heading">
        <h2 id="directory-title">{vi ? "Vòng công khai" : "Public circles"}</h2>
        <button
          className="text-button"
          onClick={() => {
            setPages([]);
            reload((n) => n + 1);
          }}
        >
          <RefreshCw size={15} />
          {vi ? "Làm mới" : "Refresh"}
        </button>
      </div>
      {error ? (
        <p role="status">
          {vi
            ? "Không thể tải danh sách từ máy chủ FiberCircle. Hãy thử làm mới."
            : "Can’t load the public directory from FiberCircle. Try refreshing."}
        </p>
      ) : !data ? (
        <p role="status">{vi ? "Đang tải…" : "Loading circles…"}</p>
      ) : !data.items.length ? (
        <p>
          {vi
            ? "Chưa có vòng công khai. Bạn có thể tạo vòng và mời mọi người tham gia."
            : "No public circles yet. Create a circle to welcome members."}
        </p>
      ) : (
        <div className="directory-grid">
          {data.items.map((item) => {
            const open =
              item.status === "forming" && item.approved < item.params.n;
            return (
              <article className="card" key={item.id}>
                <div className="directory-heading">
                  <span className={open ? "accepting" : ""}>
                    {availability(item, vi)}
                  </span>
                  <span>
                    <UsersRound size={16} /> {item.approved}/{item.params.n}
                  </span>
                </div>
                <h3>{item.name}</h3>
                <p>
                  <strong>
                    {totalText(item.params.contribution, item.asset, locale)}
                  </strong>{" "}
                  · {cadence(item.period, vi)}
                </p>
                <progress
                  aria-label={vi ? "Thành viên đã duyệt" : "Approved members"}
                  max={item.params.n}
                  value={item.approved}
                />
                <button
                  className="text-button"
                  onClick={() => navigate("/discover/" + item.id)}
                >
                  {open
                    ? vi
                      ? "Xem và tham gia"
                      : "Review and join"
                    : vi
                      ? "Xem chi tiết"
                      : "View details"}{" "}
                  <ArrowRight size={16} />
                </button>
              </article>
            );
          })}
        </div>
      )}
      <div className="inline-actions">
        {before && (
          <button
            className="text-button"
            onClick={() => setPages((p) => p.slice(0, -1))}
          >
            {vi ? "Trang trước" : "Previous"}
          </button>
        )}
        {data?.next && (
          <button
            className="text-button"
            onClick={() => setPages((p) => [...p, data.next!])}
          >
            {vi ? "Trang tiếp" : "Next"}
          </button>
        )}
      </div>
    </section>
  );
}
