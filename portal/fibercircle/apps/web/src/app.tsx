import {
  ArrowRight,
  Bell,
  CalendarDays,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Copy as CopyIcon,
  ExternalLink,
  Globe2,
  History,
  LayoutGrid,
  Plus,
  RefreshCw,
  ShieldCheck,
  UsersRound,
  Wallet as WalletIcon,
  X,
} from "lucide-react";
import {
  useCallback,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ApiError,
  type Circle,
  type CoordinatorApi,
  type HistoryEvent,
  type Invitation,
  type PublicCircle,
  type Membership,
  type Relay,
  type Round,
  type Session,
  circlePath,
  readLocal,
  roundRef,
} from "./api";
import {
  Dashboard,
  chainText,
  circleName,
  displayName,
  type View,
} from "./dashboard";
import { copy, type Copy, type Locale } from "./i18n";
import {
  CKB,
  RUSD,
  assetLabel,
  dateText,
  matchesPaymentWindow,
  parseAmount,
  requestQuote,
  shortAddress,
  totalText,
  verifyDraw,
} from "./model";
import { routingFeeCap, type Connection, type Payments } from "./payment";
import { router, fundingAllowed } from "./router";
import { makeSample, sampleHistory, sampleMe } from "./sample";
import { Directory, cadence, availability } from "./directory";
import { PudgeReceipt } from "./pudge-receipt";
import type { WalletAdapter, PortalAccount } from "./adapter";
import {
  acceptSession,
  matchesAccount,
  validateChallenge,
} from "./portal-session";

type Modal =
  | "wallet"
  | "invite"
  | "charge"
  | "request"
  | "draw"
  | "help"
  | "payment"
  | "notifications";
type SavedCircle = { id: string; name: string };
type Path =
  | { kind: "home" | "sample" | "new" | "circles" }
  | { kind: "circle" | "join" | "discover"; id: string };

const nav = [
  { key: "overview", icon: LayoutGrid },
  { key: "schedule", icon: CalendarDays },
  { key: "members", icon: UsersRound },
  { key: "history", icon: History },
] as const;
const sampleOnly = import.meta.env.VITE_CIRCLE_SAMPLE_ONLY === "true";
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const localPath = () => location.pathname.slice(basePath.length) || "/";
const sessionKey = "fibercircle-session";
const unix = () => Math.floor(Date.now() / 1000);

function currentPath(path: string): Path {
  const a = /^\/circles\/([a-f0-9-]{36})\/?$/.exec(path);
  if (a) return { kind: "circle", id: a[1]! };
  const listing = /^\/discover\/([a-f0-9-]{36})\/?$/.exec(path);
  if (listing) return { kind: "discover", id: listing[1]! };
  const b = /^\/join\/([a-f0-9]{48})\/?$/.exec(path);
  if (b) return { kind: "join", id: b[1]! };
  if (path === "/new" || path === "/circles" || path === "/sample")
    return { kind: path.slice(1) as "new" | "circles" | "sample" };
  return { kind: "home" };
}

function loadSession(): Session | null {
  const saved = readLocal<Session | null>(sessionKey, null, sessionStorage);
  return saved && saved.expiresAt > unix() ? saved : null;
}

function errorCopy(error: unknown, t: Copy): string {
  if (
    error instanceof Error &&
    error.message === "Invalid FiberCircle challenge"
  )
    return t.unavailable;
  if (error instanceof ApiError) {
    if (error.status === 401) return t.accountError;
    if (error.status === 403) return t.access;
    if (error.status === 404) return t.notFound;
    if (error.status === 409) return t.conflict;
    if (error.status >= 500) return t.unavailable;
  }
  if (error instanceof RangeError) return t.invalidAmount;
  if (error instanceof TypeError) return t.unavailable;
  return t.error;
}

export function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true">
        <i />
      </span>
      <span>
        Fiber<span>Circle</span>
      </span>
    </span>
  );
}

function ModalFrame({
  title,
  close,
  children,
  t,
}: {
  title: string;
  close(): void;
  children: ReactNode;
  t: Copy;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      className="dialog"
      ref={ref}
      onCancel={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          const bounds = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < bounds.left ||
            event.clientX > bounds.right ||
            event.clientY < bounds.top ||
            event.clientY > bounds.bottom
          )
            close();
        }
      }}
      aria-labelledby="modal-title"
    >
      <div className="modal-heading">
        <h2 id="modal-title">{title}</h2>
        <button
          type="button"
          className="icon-button"
          onClick={close}
          aria-label={t.close}
        >
          <X size={21} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

type Props = {
  api: CoordinatorApi;
  wallet: WalletAdapter;
  payments: Payments;
  portal?: {
    path: string;
    navigateTo: (path: string) => void;
    account: PortalAccount;
  };
};
const CircleActions = lazy(() => import("./circle-actions"));

export function App({ api, wallet, payments, portal }: Props) {
  const [locale, setLocale] = useState<Locale>(() =>
    localStorage.getItem("fibercircle-locale") === "vi" ? "vi" : "en",
  );
  const account = portal?.account;
  const vi = locale === "vi";
  const t = useMemo(
    () =>
      account
        ? {
            ...copy[locale],
            connect: !account.address
              ? vi
                ? "Kết nối ví CellRoute"
                : "Connect portal wallet"
              : !account.supported
                ? vi
                  ? "Đổi ví"
                  : "Switch wallet"
                : vi
                  ? "Xác minh ví"
                  : "Verify wallet",
            connectTitle: vi ? "Ví CellRoute" : "Portal wallet",
            connectDescription: !account.address
              ? vi
                ? "Kết nối ví trên CellRoute để tham gia dây hụi."
                : "Connect your CellRoute wallet to join a circle."
              : !account.supported
                ? vi
                  ? "Hãy chọn ví JoyID hoặc CKB secp256k1 trên Testnet."
                  : "Select a JoyID or CKB secp256k1 wallet on Testnet."
                : vi
                  ? "Ký một thông điệp để xác minh ví CellRoute. Không gửi giao dịch."
                  : "Verify your connected wallet with a message signature. No transaction will be sent.",
            accountError: vi
              ? "Phiên hoặc chữ ký không hợp lệ. Hãy xác minh lại ví."
              : "Session or signature invalid. Verify your wallet again.",
            confirmSignIn: vi ? "Ký xác minh ví" : "Sign to verify wallet",
            unavailable: vi
              ? "Không kết nối được với máy chủ FiberCircle. Hãy thử lại sau."
              : "FiberCircle coordinator unavailable. Please try again later.",
            confirmDescription: vi
              ? "Kiểm tra thông điệp trước khi ký bằng ví CellRoute. Không gửi giao dịch."
              : "Review this message before signing with your portal wallet. No transaction will be sent.",
            signOut: vi ? "Đăng xuất FiberCircle" : "Sign out of FiberCircle",
          }
        : copy[locale],
    [account, locale, vi],
  );
  const [path, setPath] = useState(() =>
    sampleOnly ? "/sample" : localPath(),
  );
  const route = currentPath(sampleOnly ? "/sample" : (portal?.path ?? path));
  const circleId = route.kind === "circle" ? route.id : null;
  const inviteToken =
    route.kind === "join"
      ? "/invites/" + route.id
      : route.kind === "discover"
        ? "/public-circles/" + route.id
        : null;
  const [view, setView] = useState<View>("overview");
  const [session, setSession] = useState(() => {
    if (sampleOnly) return null;
    if (!account) return loadSession();
    const saved = account.session.current;
    return matchesAccount(account, saved) ? saved : null;
  });
  const [challenge, setChallenge] = useState<
    | (Awaited<ReturnType<CoordinatorApi["challenge"]>> & { address: string })
    | null
  >(null);
  const [sampleCircle, setSample] = useState<Circle | null>(null);
  const [circleResult, setCircle] = useState<Circle | null>(null);
  const [known, setKnown] = useState<SavedCircle[]>([]);
  const [invitation, setInvitation] = useState<{
    token: string;
    value: Invitation | PublicCircle;
  } | null>(null);
  const [membership, setMembership] = useState<Membership | null>(null);
  const [events, setEvents] = useState<HistoryEvent[]>([]);
  const [modal, setModal] = useState<Modal | null>(null);
  const [inviteUrl, setInviteUrl] = useState("");
  const [checkedDraw, setCheckedDraw] = useState<boolean | null>(null);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [starting, setStarting] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "error" | "success";
    text: string;
  } | null>(null);
  const [readError, setReadError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const pendingCreate = useRef<FormData | null>(null);
  const circle = circleResult?.id === circleId ? circleResult : null;
  const invitationValue =
    invitation?.token === inviteToken ? invitation.value : null;
  const listing =
    invitationValue && "approved" in invitationValue ? invitationValue : null;
  const preview =
    route.kind === "sample" || (route.kind === "home" && !session);
  const shown = preview ? sampleCircle : circle;
  const asset =
    shown?.asset ??
    invitationValue?.asset ??
    (router?.publicRouter ? CKB : RUSD);
  const round = shown?.round;
  const me = shown?.applicants.find((person) =>
    preview
      ? person.index === sampleMe
      : person.lockHash === session?.wallet.lockHash,
  );
  const isWinner = !!me && me.index !== null && me.index === round?.winner;
  const organise =
    !!session &&
    !!circle &&
    session.wallet.lockHash === circle.organiser.lockHash;
  const myInvoice =
    me?.index == null
      ? undefined
      : round?.invoices.find((entry) => entry.memberIndex === me.index);
  const request =
    round?.phase === "requests" && !!me?.position && !me.position.received;
  const myRequest = round?.requests.some(
    (item) => item.memberIndex === me?.index,
  );
  const quote =
    request && me && shown && round
      ? requestQuote(
          shown.params,
          round.number,
          me,
          shown.defaults.some((item) => item.memberIndex === me.index),
        )
      : null;

  function navigate(target: string) {
    if (sampleOnly && target !== "/sample" && target !== "/") {
      show("wallet");
      return;
    }
    if (portal) {
      if (target !== portal.path) portal.navigateTo(target);
    } else if (target !== localPath()) {
      history.pushState(null, "", basePath + target);
    }
    setView("overview");
    setPath(target);
    setReadError("");
    setFeedback(null);
    window.scrollTo(0, 0);
  }

  useEffect(() => {
    if (!session || !account) return;
    const invalidate = (rejected: Session) => {
      if (rejected !== session || account.session.current !== session) return;
      account.session.current = null;
      payments.disconnect();
      setSession(null);
      setConnection(null);
      setCircle(null);
      setModal(null);
    };
    api.onUnauthorized = invalidate;
    const timer = window.setTimeout(
      () => invalidate(session),
      Math.max(0, session.expiresAt * 1000 - Date.now()),
    );
    return () => {
      api.onUnauthorized = undefined;
      window.clearTimeout(timer);
    };
  }, [session, account, payments, api]);
  const embedded = Boolean(portal);
  useEffect(() => {
    if (!portal?.path) return;
    pendingCreate.current = null;
    setView("overview");
    setModal(null);
    setFeedback(null);
    setReadError("");
  }, [portal?.path]);
  useEffect(() => {
    if (embedded) return;
    function back() {
      setPath(sampleOnly ? "/sample" : localPath());
      setView("overview");
      setReadError("");
      setFeedback(null);
    }
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [embedded]);
  useEffect(() => {
    if (!embedded) document.documentElement.lang = locale;
    localStorage.setItem("fibercircle-locale", locale);
  }, [locale, embedded]);
  useEffect(() => {
    void makeSample().then(setSample);
  }, []);
  const knownLock =
    session?.wallet.lockHash ?? (account?.supported ? account.lockHash : "");
  useEffect(() => {
    setKnown(
      knownLock
        ? readLocal<SavedCircle[]>("fibercircle-known:" + knownLock, [])
        : [],
    );
  }, [knownLock]);

  function remember(id: string, name: string, who: Session) {
    const storageKey = "fibercircle-known:" + who.wallet.lockHash;
    const current = readLocal<SavedCircle[]>(storageKey, []);
    const next = [{ id, name }, ...current.filter((entry) => entry.id !== id)];
    localStorage.setItem(storageKey, JSON.stringify(next));
    setKnown(next);
  }

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      if (!circleId || !session) return;
      try {
        const next = await api.call<Circle>(
          circlePath(circleId),
          session,
          undefined,
          signal,
        );
        if (signal?.aborted) return;
        setCircle(next);
        setReadError("");
      } catch (error) {
        if (signal?.aborted) return;
        if (error instanceof ApiError && error.status === 403) {
          try {
            const result = await api.call<Membership>(
              circlePath(circleId, "/membership"),
              session,
              undefined,
              signal,
            );
            if (!signal?.aborted) {
              setMembership(result);
              setReadError("");
              setCircle(null);
            }
            return;
          } catch {
            if (signal?.aborted) return;
          }
        }
        setReadError(errorCopy(error, t));
      }
    },
    [api, circleId, session, t],
  );

  const loadEvents = useCallback(
    async (signal?: AbortSignal) => {
      if (!circleId || !session) return;
      let cursor: number | null = 0;
      const loaded: HistoryEvent[] = [];
      try {
        do {
          const page: { events: HistoryEvent[]; nextAfter: number | null } =
            await api.call(
              circlePath(circleId, `/history?after=${cursor}`),
              session,
              undefined,
              signal,
            );
          loaded.push(...page.events);
          cursor = page.nextAfter;
        } while (cursor !== null && !signal?.aborted);
        if (!signal?.aborted) setEvents(loaded);
      } catch {
        /* The circle view surfaces access and connection errors. */
      }
    },
    [api, circleId, session],
  );

  useEffect(() => {
    setEvents([]);
    if (!circleId || !session) return;
    const controller = new AbortController();
    let fetching = false;
    const poll = async () => {
      if (fetching) return;
      fetching = true;
      try {
        await Promise.all([
          refresh(controller.signal),
          loadEvents(controller.signal),
        ]);
      } finally {
        fetching = false;
      }
    };
    void poll();
    const timer = setInterval(poll, 4000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [circleId, session, refresh, loadEvents]);

  useEffect(() => {
    if (!inviteToken) return;
    const controller = new AbortController();
    setReadError("");
    void api
      .call<Invitation | PublicCircle>(
        inviteToken,
        null,
        undefined,
        controller.signal,
      )
      .then((value) => {
        if (!controller.signal.aborted)
          setInvitation({ token: inviteToken, value });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setReadError(errorCopy(error, t));
      });
    return () => controller.abort();
  }, [api, inviteToken, t]);

  useEffect(() => {
    if (!session || !connection) return;
    let active = true;
    let waiting = false;
    const poll = async () => {
      if (waiting) return;
      waiting = true;
      try {
        const state = await payments.call("status", { asset });
        if (active)
          setConnection((previous) =>
            previous &&
            previous.phase === state.phase &&
            previous.local === state.local &&
            previous.remote === state.remote &&
            previous.publicKey === state.publicKey
              ? previous
              : state,
          );
      } catch {
        if (active) setConnection(null);
      } finally {
        waiting = false;
      }
    };
    const interval = setInterval(poll, 6000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [session, Boolean(connection), asset, payments]);

  useEffect(() => {
    if (
      !circle ||
      !session ||
      !round ||
      !isWinner ||
      !connection ||
      !["collecting", "settling"].includes(round.phase)
    )
      return;
    let active = true;
    let waiting = false;
    const controller = new AbortController();
    const observe = async () => {
      if (waiting) return;
      const targets = round.invoices.filter(
        (item) => item.status === "pending" || item.status === "held",
      );
      if (targets.length === 0) return;
      waiting = true;
      try {
        const observed = await payments.call("observe", {
          hashes: targets.map((item) => item.hash),
        });
        let posted = false;
        for (const item of targets) {
          if (!active) return;
          const result = observed[item.hash];
          const status =
            result === "Paid"
              ? "settled"
              : result === "Received" &&
                  item.status === "pending" &&
                  round.deadline &&
                  unix() < round.deadline
                ? "held"
                : null;
          if (status) {
            await api.call(
              circlePath(circle.id, "/round/report"),
              session,
              { ...roundRef(round), hash: item.hash, status },
              controller.signal,
            );
            posted = true;
          }
        }
        if (posted && active) await refresh(controller.signal);
      } catch {
        /* A stale attempt cannot update a later round. The next poll refreshes this view. */
      } finally {
        waiting = false;
      }
    };
    void observe();
    const timer = setInterval(observe, 3500);
    return () => {
      active = false;
      controller.abort();
      clearInterval(timer);
    };
  }, [
    api,
    session,
    round,
    Boolean(connection),
    isWinner,
    circle?.id,
    payments,
    refresh,
  ]);

  function show(kind: Modal) {
    if (kind === "wallet" && account && !sampleOnly && !account.supported) {
      setModal(null);
      account.open();
      return;
    }
    setFeedback(null);
    setModal(kind);
    if (kind === "draw") setCheckedDraw(null);
    if (
      kind === "wallet" &&
      account &&
      !sampleOnly &&
      !session &&
      (!challenge || challenge.expiresAt <= unix())
    )
      signIn();
  }

  function operate(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFeedback(null);
    void action()
      .catch((error) =>
        setFeedback({ kind: "error", text: errorCopy(error, t) }),
      )
      .finally(() => {
        running.current = false;
        setBusy(false);
      });
  }

  function mutate(
    endpoint: string,
    data: unknown,
    done?: (result: Circle) => void,
  ) {
    if (!circle || !session) {
      show("wallet");
      return;
    }
    operate(async () => {
      const result = await api.call<Circle>(
        circlePath(circle.id, endpoint),
        session,
        data,
      );
      done?.(result);
      await Promise.all([refresh(), loadEvents()]);
    });
  }

  function signIn() {
    operate(async () => {
      if (!challenge || challenge.expiresAt <= unix()) {
        const address = account?.address ?? (await wallet.connect());
        if (!address.startsWith("ckt1")) throw new Error("Testnet required");
        const data = await api.challenge(address);
        if (account) {
          await account.assertCurrent();
          validateChallenge(data, address);
        }
        setChallenge({ ...data, address });
        return;
      }
      if (account) validateChallenge(challenge, account.address);
      const proof = await wallet.sign(challenge.address, challenge.message);
      setChallenge(null);
      const next = await api.authenticate(challenge.challengeId, proof);
      if (account) await acceptSession(account, next);
      else sessionStorage.setItem(sessionKey, JSON.stringify(next));
      setSession(next);
      setModal(null);
      const draft = pendingCreate.current;
      pendingCreate.current = null;
      if (draft && route.kind === "new") await submitCircle(draft, next);
      else if (route.kind === "home" || route.kind === "sample")
        navigate("/circles");
    });
  }

  function signOut() {
    payments.disconnect();
    setConnection(null);
    setCircle(null);
    setSession(null);
    setChallenge(null);
    setModal(null);
    if (!account) sessionStorage.removeItem(sessionKey);
    void wallet.disconnect().catch(() => undefined);
    navigate(account ? "/circles" : "/");
  }

  function invite() {
    if (!circle || !session) return;
    show("invite");
    setInviteUrl("");
    operate(async () => {
      const result = await api.call<{ token: string; url: string }>(
        circlePath(circle.id, "/invite"),
        session,
        {},
      );
      setInviteUrl(result.url);
    });
  }

  function joinCircle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) {
      show("wallet");
      return;
    }
    if (!connection || !invitationValue || !inviteToken) {
      show("payment");
      return;
    }
    operate(async () => {
      const result = await api.call<Membership>(
        inviteToken + "/join",
        session,
        { fiberKey: connection.publicKey },
      );
      remember(result.id, invitationValue.name, session);
      setMembership(result);
      navigate(circlePath(result.id));
    });
  }

  function startPayment() {
    if (!session) {
      show("wallet");
      return;
    }
    operate(async () => {
      setStarting(true);
      try {
        setConnection(
          await payments.open(session.wallet.lockHash, asset, locale),
        );
      } finally {
        setStarting(false);
      }
    });
  }

  function createCircle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!session) {
      pendingCreate.current = data;
      show("wallet");
      return;
    }
    operate(() => submitCircle(data, session));
  }

  async function submitCircle(data: FormData, session: Session) {
    const contribution = parseAmount(String(data.get("contribution")));
    const base = String(data.get("base") ?? "").trim();
    const result = await api.call<Circle>("/circles", session, {
      name: String(data.get("name")).trim(),
      ...(portal && { listed: data.has("listed") }),
      asset: String(data.get("asset")),
      bond: parseAmount(String(data.get("bond"))).toString(),
      liquidityProvider: String(data.get("liquidity")),
      period: Number(data.get("period")) * 86400,
      requestWindow: Number(data.get("requests")) * 60,
      params: {
        n: Number(data.get("size")),
        contribution: contribution.toString(),
        baseDeposit: (base ? parseAmount(base) : contribution * 2n).toString(),
        commission: parseAmount(
          String(data.get("commission") || "0"),
        ).toString(),
        window: Number(data.get("window")) * 3600,
        challengeWindow: Number(data.get("review")) * 60,
        feeRateBp: Number(data.get("feeRate")),
        lpShareBp: 2000,
        depositShareBp: 5000,
      },
    });
    remember(result.id, result.name, session);
    navigate(circlePath(result.id));
  }

  async function freshRound(expected: Round): Promise<Circle> {
    if (!circle || !session) throw new Error("Session required");
    const fresh = await api.call<Circle>(circlePath(circle.id), session);
    if (
      fresh.round?.number !== expected.number ||
      fresh.round.attempt !== expected.attempt
    )
      throw new ApiError(409, "Round changed");
    return fresh;
  }

  function requestTurn() {
    if (!circle || !session || !round?.requestMessage) return;
    const message = round.requestMessage;
    operate(async () => {
      const signature = await wallet.sign(session.wallet.address, message);
      await api.call(circlePath(circle.id, "/round/request"), session, {
        ...roundRef(round),
        signature,
      });
      setModal(null);
      await refresh();
    });
  }

  function publish() {
    if (
      !circle ||
      !round ||
      !session ||
      !isWinner ||
      connection?.phase !== "ready"
    )
      return;
    operate(async () => {
      const fresh = await freshRound(round);
      const active = fresh.round!;
      if (active.phase !== "awaiting-invoices" || !active.organiserApproved)
        throw new ApiError(409, "Round changed");
      const invoices: Relay[] = [];
      for (const memberIndex of active.outstanding) {
        invoices.push({
          memberIndex,
          ...(await payments.call("create", {
            scope: `${fresh.id}:${active.number}:${active.attempt}:${memberIndex}`,
            asset: fresh.asset,
            amount: fresh.params.contribution,
            seconds: Number(fresh.params.window),
          })),
        });
      }
      await api.call(circlePath(fresh.id, "/round/invoices"), session, {
        ...roundRef(active),
        invoices,
      });
      await refresh();
    });
  }

  function pay() {
    if (preview) {
      setSample((before) =>
        before?.round
          ? {
              ...before,
              round: {
                ...before.round,
                invoices: before.round.invoices.map((item) =>
                  item.memberIndex === sampleMe
                    ? { ...item, status: "held", paidReported: true }
                    : item,
                ),
              },
            }
          : before,
      );
      setModal(null);
      setFeedback({ kind: "success", text: t.sampleLocked });
      return;
    }
    if (!circle || !round || !session || connection?.phase !== "ready") return;
    operate(async () => {
      const fresh = await freshRound(round);
      const active = fresh.round!;
      const {
        invoice: relay,
        round: number,
        attempt,
      } = await api.call<{
        invoice: Relay | null;
        round?: number;
        attempt?: number;
      }>(circlePath(fresh.id, "/round/invoice"), session);
      const winner = fresh.applicants.find(
        (member) => member.index === active.winner,
      );
      if (
        !relay ||
        !winner ||
        number !== active.number ||
        attempt !== active.attempt ||
        !matchesPaymentWindow(fresh, active, relay, unix())
      ) {
        throw new ApiError(409, "Round or payment changed");
      }
      if (
        !(await payments.call("pay", {
          asset: fresh.asset,
          amount: fresh.params.contribution,
          invoice: relay.invoice,
          hash: relay.hash,
          payee: winner.fiberKey,
        }))
      ) {
        throw new Error("Payment failed");
      }
      await api.call(circlePath(fresh.id, "/round/report"), session, {
        ...roundRef(active),
        hash: relay.hash,
        status: "paid",
      });
      setModal(null);
      setFeedback({ kind: "success", text: t.paymentReported });
      await refresh();
    });
  }

  function handleCommission() {
    if (!circle || !round || !session || !connection) return;
    operate(async () => {
      const fresh = await freshRound(round);
      const active = fresh.round!;
      const commission = active.commission;
      if (
        active.phase !== "commission" ||
        !commission ||
        commission.confirmed ||
        fresh.chain.status !== "matched" ||
        fresh.chain.state?.phase !== "open"
      )
        throw new ApiError(409, "Commission changed");
      const path = circlePath(fresh.id, "/round/commission/invoice");
      if (organise) {
        if (commission.hash) {
          const status = (
            await payments.call("observe", { hashes: [commission.hash] })
          )[commission.hash];
          if (status === "Paid" && commission.receipt) {
            const signature = await wallet.sign(
              session.wallet.address,
              commission.receipt,
            );
            await api.call(
              circlePath(fresh.id, "/round/commission/confirm"),
              session,
              {
                ...roundRef(active),
                hash: commission.hash,
                signature,
              },
            );
            await refresh();
            return;
          }
          if (status !== "Expired" && status !== "Cancelled") {
            setFeedback({ kind: "success", text: t.commissionPending });
            return;
          }
          if (
            !(await payments.call("retireCommission", {
              hash: commission.hash,
            }))
          )
            throw new ApiError(409, "Commission invoice changed");
        }
        const invoice = await payments.call("createCommission", {
          asset: fresh.asset,
          amount: fresh.params.commission,
        });
        await api.call(path, session, {
          ...roundRef(active),
          ...invoice,
          replaces: commission.hash,
        });
      } else if (isWinner && commission.hash) {
        const relay = await api.call<{
          invoice: { invoice: string; hash: string; payee: string } | null;
          round: number;
          attempt: number;
        }>(path, session);
        if (
          !relay.invoice ||
          relay.invoice.hash !== commission.hash ||
          relay.round !== active.number ||
          relay.attempt !== active.attempt
        )
          throw new ApiError(409, "Commission invoice changed");
        if (
          !(await payments.call("pay", {
            ...relay.invoice,
            asset: fresh.asset,
            amount: fresh.params.commission,
          }))
        )
          throw new Error("Commission payment failed");
        setFeedback({ kind: "success", text: t.paymentReported });
      }
      await refresh();
    });
  }

  function resolvePayments(refund: boolean) {
    if (!circle || !round || !session || !connection || !isWinner) return;
    operate(async () => {
      const fresh = await freshRound(round);
      const active = fresh.round!;
      if (
        refund
          ? !["refunding", "needs-review"].includes(active.phase)
          : active.phase !== "settling" ||
            fresh.chain.status !== "matched" ||
            fresh.chain.state?.phase !== "open"
      )
        throw new ApiError(409, "Round changed");
      for (const item of active.invoices) {
        if (["cancelled", "refunded", "settled"].includes(item.status))
          continue;
        const status = refund
          ? await payments.call("refund", {
              hash: item.hash,
              wasHeld: item.status === "held",
            })
          : (await payments.call("settle", { hash: item.hash }))
            ? "settled"
            : null;
        if (status)
          await api.call(circlePath(fresh.id, "/round/report"), session, {
            ...roundRef(active),
            hash: item.hash,
            status,
          });
        else throw new Error("Settlement pending");
      }
      await refresh();
    });
  }

  function copyText(value: string) {
    operate(async () => {
      await navigator.clipboard.writeText(value);
      setFeedback({ kind: "success", text: t.copied });
    });
  }

  function actionCard(): ReactNode {
    if (!shown || !round) return null;
    let heading = t.today;
    let description = t.noRole;
    let action: ReactNode = null;
    let value: string | undefined;
    if (round.phase === "awaiting-commit") {
      heading = t.awaitingCommit;
      description = t.commitHint;
      action = (
        <>
          <details className="technical compact-details">
            <summary>{t.commitment}</summary>
            <div className="tech-content">
              <code>{round.commit}</code>
            </div>
          </details>
          {organise && (
            <button
              className="button primary full"
              disabled={busy}
              onClick={() => mutate("/round/confirm-draw", roundRef(round))}
            >
              {t.checkCommit}
              <ArrowRight size={18} />
            </button>
          )}
        </>
      );
    } else if (request) {
      heading = t.requestTurn;
      description = myRequest ? t.requestSent : t.requestHint;
      if (quote) value = totalText(quote.fee, asset, locale);
      if (!myRequest)
        action = (
          <button
            className="button primary full"
            onClick={() => show("request")}
          >
            {t.reviewRequest}
            <ArrowRight size={18} />
          </button>
        );
    } else if (round.phase === "awaiting-invoices") {
      heading = t.awaitingInvoices;
      description = round.organiserApproved ? t.winnerHint : t.waitApproval;
      const coverage = round.bondAvailable;
      if (coverage && BigInt(coverage.required) > BigInt(coverage.available)) {
        heading = t.bondBlocked;
        description = t.bondWait;
        if (isWinner && coverage.topUp !== null) {
          value = totalText(coverage.topUp, asset, locale);
          action = (
            <button
              className="button primary full"
              disabled={busy}
              onClick={() => mutate("/round/full-collateral", roundRef(round))}
            >
              {circle?.chainId ? t.confirmCollateral : t.fundCollateral}
              <ArrowRight size={18} />
            </button>
          );
        }
      } else if (organise && !round.organiserApproved)
        action = (
          <button
            className="button primary full"
            disabled={busy}
            onClick={() => mutate("/round/approve", roundRef(round))}
          >
            {t.approveRound}
            <Check size={17} />
          </button>
        );
      else if (
        isWinner &&
        round.organiserApproved &&
        connection?.remote !== undefined &&
        BigInt(connection.remote) <
          BigInt(shown.params.contribution) * BigInt(round.outstanding.length)
      )
        description = t.insufficientInbound;
      else if (isWinner && round.organiserApproved)
        action =
          connection?.phase === "ready" ? (
            <button
              className="button primary full"
              disabled={busy}
              onClick={publish}
            >
              {t.publish}
              <ArrowRight size={18} />
            </button>
          ) : (
            <button
              className="button primary full"
              onClick={() => show("payment")}
            >
              {t.setupPayment}
              <ArrowRight size={18} />
            </button>
          );
    } else if (round.phase === "collecting" && myInvoice) {
      const due = myInvoice.status === "pending" && !myInvoice.paidReported;
      heading = due ? t.contributionDue : t.readyTitle;
      value = totalText(shown.params.contribution, asset, locale);
      description = due
        ? preview
          ? t.sampleActionText
          : t.payHint
        : myInvoice.paidReported && myInvoice.status === "pending"
          ? t.paymentReported
          : t[myInvoice.status];
      if (
        due &&
        (preview ||
          (circle && matchesPaymentWindow(circle, round, myInvoice, unix())))
      ) {
        action =
          preview || connection?.phase === "ready" ? (
            <button
              className="button primary full"
              onClick={() => show("charge")}
            >
              {preview ? t.samplePay : t.pay}
              <ArrowRight size={18} />
            </button>
          ) : (
            <button
              className="button primary full"
              onClick={() => show("payment")}
            >
              {t.setupPayment}
              <ArrowRight size={18} />
            </button>
          );
      } else if (due) description = t.chainPayHint;
    } else if (round.phase === "awaiting-close") {
      heading = t.closePending;
      description = t.commissionClose;
      if (organise || isWinner)
        action = (
          <button
            className="button primary full"
            disabled={busy || circle?.chain.state?.number !== round.number + 1}
            onClick={() => mutate("/round/confirm-close", roundRef(round))}
          >
            {t.commissionClose}
            <ArrowRight size={18} />
          </button>
        );
    } else if (round.phase === "commission" && round.commission) {
      heading = t.commissionDue;
      value = totalText(shown.params.commission, asset, locale);
      if (round.commission.confirmed) {
        description = t.commissionCloseHint;
        if (organise || isWinner)
          action = (
            <button
              className="button primary full"
              disabled={busy}
              onClick={() =>
                mutate("/round/commission/confirm-close", roundRef(round))
              }
            >
              {t.commissionClose}
              <ArrowRight size={18} />
            </button>
          );
      } else {
        description = round.commission.hash
          ? t.commissionPayHint
          : t.commissionIssueHint;
        const canAct = organise || (isWinner && round.commission.hash);
        if (canAct && circle?.chain.status !== "matched")
          description = t.chainPayHint;
        if (canAct && circle?.chain.status === "matched") {
          const ready = connection?.phase === "ready";
          const label = organise
            ? round.commission.hash
              ? t.commissionCheck
              : t.commissionCreate
            : t.commissionPay;
          action = (
            <button
              className="button primary full"
              disabled={busy}
              onClick={() => (ready ? handleCommission() : show("payment"))}
            >
              {ready ? label : t.setupPayment}
              <ArrowRight size={18} />
            </button>
          );
        }
      }
    } else if (
      (round.phase === "settling" ||
        round.phase === "refunding" ||
        round.phase === "needs-review") &&
      isWinner
    ) {
      const refund = round.phase !== "settling";
      heading = refund ? t.returnPayments : t.settle;
      description = refund
        ? t.refundHint
        : circle?.chain.status === "matched"
          ? t.settleHint
          : t.chainPayHint;
      const unresolved = round.invoices.some(
        (item) => item.status === "pending" || item.status === "held",
      );
      if (unresolved && (refund || circle?.chain.status === "matched")) {
        action = connection ? (
          <button
            className="button primary full"
            disabled={busy}
            onClick={() => resolvePayments(refund)}
          >
            {heading}
            <ArrowRight size={18} />
          </button>
        ) : (
          <button
            className="button primary full"
            onClick={() => show("payment")}
          >
            {t.setupPayment}
            <ArrowRight size={18} />
          </button>
        );
      }
    } else if (round.phase === "challenge") description = t.challengeHint;
    else if (round.phase === "needs-review") description = t.reviewHint;
    return (
      <section className="card next-card">
        <div className="action-heading">
          <span className="round-icon">
            <Clock3 size={21} />
          </span>
          <h2>{heading}</h2>
        </div>
        {value && <div className="action-value">{value}</div>}
        {round.deadline && (
          <div className="action-deadline">
            {t.windowEnds} <strong>{dateText(round.deadline, locale)}</strong>
          </div>
        )}
        <p>{description}</p>
        {action}
      </section>
    );
  }

  const mobileNav = (
    <nav className="mobile-nav" aria-label={t.yourCircle}>
      {nav.map(({ key, icon: Icon }) => (
        <button
          key={key}
          className={view === key && shown ? "selected" : ""}
          aria-current={view === key && shown ? "page" : undefined}
          onClick={() => {
            if (!shown) navigate("/sample");
            setView(key);
          }}
        >
          <Icon size={21} />
          {t[key]}
        </button>
      ))}
    </nav>
  );
  const historyItems = preview ? sampleHistory : events;
  const reminders = historyItems.filter(
    (item) =>
      item.type === "payment-reminder" &&
      (organise ||
        (Array.isArray(item.details.members) &&
          item.details.members.includes(me?.index))),
  );
  const readableError = readError && !feedback ? readError : null;
  const message =
    feedback ??
    (readableError ? { kind: "error" as const, text: readableError } : null);
  const pageTitle =
    portal && route.kind === "circles"
      ? vi
        ? "Khám phá các vòng"
        : "Explore circles"
      : shown
        ? t[view]
        : route.kind === "new"
          ? t.createTitle
          : route.kind === "discover"
            ? vi
              ? "Thông tin vòng"
              : "Circle details"
            : route.kind === "join"
              ? t.inviteTitle
              : route.kind === "circle"
                ? t.yourCircle
                : t.myCircles;
  const savedMembership = membership?.id === circleId ? membership : null;

  return (
    <div className="shell" lang={locale}>
      {!portal && (
        <aside className="sidebar">
          <button
            className="brand-button"
            onClick={() => navigate(session ? "/circles" : "/")}
          >
            <Brand />
          </button>
          <div className="sidebar-body">
            <span className="sidebar-label">{t.yourCircle}</span>
            <button
              className="circle-switch"
              onClick={() => navigate("/circles")}
            >
              <span className="circle-switch-icon">
                <UsersRound size={19} />
              </span>
              <span>
                <strong>
                  {shown ? circleName(shown, preview, t) : t.myCircles}
                </strong>
                <small>{preview ? t.sample : t.testnet}</small>
              </span>
              <ChevronDown size={16} />
            </button>
            <nav aria-label={t.yourCircle} className="nav-items">
              {nav.map(({ key, icon: Icon }) => (
                <button
                  key={key}
                  className={view === key && shown ? "selected" : ""}
                  aria-current={view === key && shown ? "page" : undefined}
                  onClick={() => {
                    if (!shown) navigate("/sample");
                    setView(key);
                  }}
                >
                  <Icon size={20} />
                  {t[key]}
                </button>
              ))}
            </nav>
          </div>
          <div className="sidebar-bottom">
            <button className="side-help" onClick={() => show("help")}>
              <CircleHelp size={20} />
              {t.help}
            </button>
            <div className="side-profile">
              <span className="profile-avatar">{preview ? "LL" : "FC"}</span>
              <div>
                <strong>
                  {session
                    ? shortAddress(session.wallet.address)
                    : preview
                      ? "Lê Thu Linh"
                      : "FiberCircle"}
                </strong>
                <small>{session ? t.testnet : t.samplePosition}</small>
              </div>
            </div>
          </div>
        </aside>
      )}
      <div className="workspace">
        <header className="topbar">
          <div className="desktop-crumb">
            <button
              className="text-button"
              onClick={() => navigate("/circles")}
            >
              {t.myCircles}
            </button>
            <ChevronDown size={14} />
            <strong>{shown ? circleName(shown, preview, t) : pageTitle}</strong>
          </div>
          <button
            className="brand-button mobile-brand"
            onClick={() => navigate(session ? "/circles" : "/")}
          >
            <Brand />
          </button>
          <div className="top-actions">
            <div className="language" aria-label={t.appearance}>
              <Globe2 size={17} />
              <button
                aria-pressed={locale === "vi"}
                onClick={() => setLocale("vi")}
              >
                VI
              </button>
              <button
                aria-pressed={locale === "en"}
                onClick={() => setLocale("en")}
              >
                EN
              </button>
            </div>
            <button
              className="icon-button notifications"
              onClick={() => show("notifications")}
              aria-label={t.notifications}
            >
              <Bell size={20} />
              {reminders.length > 0 && <i />}
            </button>
            {(!account || session) && (
              <button
                className="button top-wallet"
                onClick={() => show("wallet")}
                aria-label={
                  sampleOnly ? t.sample : session ? t.connectTitle : t.connect
                }
              >
                <WalletIcon size={17} />
                <span>
                  {sampleOnly
                    ? t.sample
                    : session
                      ? shortAddress(session.wallet.address)
                      : t.connect}
                </span>
              </button>
            )}
          </div>
        </header>
        {portal && (
          <div className="circle-tools">
            {route.kind !== "circles" && (
              <button
                className="text-button"
                onClick={() => navigate("/circles")}
              >
                ← {vi ? "Danh sách vòng" : "All circles"}
              </button>
            )}
            {shown && mobileNav}
            <p>
              {preview
                ? locale === "vi"
                  ? "Dữ liệu mẫu · Không dùng tiền thật."
                  : "Sample data · Simulated payments."
                : !portal.account.supported
                  ? t.connectDescription
                  : (vi ? "Ví CellRoute · " : "Portal wallet · ") +
                    shortAddress(portal.account.address)}
            </p>
          </div>
        )}
        <main className="main" id="main">
          {!portal && import.meta.env.VITE_PORTAL_URL && (
            <a
              href={import.meta.env.VITE_PORTAL_URL}
              className="text-button"
              style={{ display: "inline-flex", marginBottom: 12 }}
            >
              ← CellRoute
            </a>
          )}
          <section className="page-heading">
            <div>
              <div className="page-context">
                {preview ? (
                  <span>
                    <i />
                    {t.sampleBadge}
                  </span>
                ) : (
                  <span>
                    <i />
                    {t.testnet}
                  </span>
                )}
              </div>
              <h1>{pageTitle}</h1>
              {shown && view === "overview" && <p>{t.overviewHint}</p>}
            </div>
            <div className="inline-actions">
              {circle && (
                <button
                  className="button secondary refresh"
                  aria-label={t.refresh}
                  onClick={() => {
                    void refresh();
                    void loadEvents();
                  }}
                >
                  <RefreshCw size={16} />
                  <span>{t.refresh}</span>
                </button>
              )}
              {!sampleOnly && route.kind !== "new" && (
                <button
                  className="button primary"
                  onClick={() => navigate("/new")}
                >
                  <Plus size={18} />
                  {t.newCircle}
                </button>
              )}
            </div>
          </section>
          {preview && <PudgeReceipt vi={locale === "vi"} />}
          {message && !modal && (
            <p
              className={`notice ${message.kind}`}
              role={message.kind === "error" ? "alert" : "status"}
            >
              {message.text}
            </p>
          )}
          {portal && organise && circle && (
            <section className="card directory-heading">
              <span>
                {circle.listed
                  ? vi
                    ? "Hiển thị trong danh sách công khai"
                    : "Listed in public circles"
                  : vi
                    ? "Chỉ qua lời mời"
                    : "Invite only"}
              </span>
              <button
                className="text-button"
                disabled={busy}
                onClick={() => mutate("/listing", { listed: !circle.listed })}
              >
                {circle.listed
                  ? vi
                    ? "Ẩn khỏi danh sách"
                    : "Unlist circle"
                  : vi
                    ? "Công khai vòng"
                    : "List publicly"}
              </button>
            </section>
          )}
          {circle && session && circle.asset === CKB && (
            <Suspense fallback={null}>
              <CircleActions
                key={circle.id + session.wallet.lockHash}
                circle={circle}
                session={session}
                api={api}
                wallet={wallet}
                vi={locale === "vi"}
                refresh={refresh}
                busy={busy}
              />
            </Suspense>
          )}
          {shown && (
            <Dashboard
              circle={shown}
              view={view}
              setView={setView}
              sample={preview}
              me={me}
              organise={organise}
              t={t}
              locale={locale}
              events={historyItems}
              busy={busy}
              invite={invite}
              start={() => mutate("/start", {})}
              decide={(member, approved, vouched) =>
                mutate("/members/decision", {
                  lockHash: member.lockHash,
                  decision: approved ? "approved" : "rejected",
                  vouched,
                })
              }
              inspectDraw={() => show("draw")}
              action={actionCard()}
              technical={
                circle && (
                  <details className="technical">
                    <summary>
                      <ShieldCheck size={18} />
                      {t.technical}
                      <span>{chainText(circle, t)}</span>
                    </summary>
                    <div className="tech-content">
                      <dl className="key-values">
                        <div>
                          <dt>{t.chainId}</dt>
                          <dd>{circle.chainId ?? "—"}</dd>
                        </div>
                        <div>
                          <dt>{t.guarantee}</dt>
                          <dd>{totalText(circle.bond, asset, locale)}</dd>
                        </div>
                        <div>
                          <dt>{t.pool}</dt>
                          <dd>{totalText(circle.pool, asset, locale)}</dd>
                        </div>
                      </dl>
                      {circle.chain.differences.length > 0 && (
                        <p>
                          <code>{circle.chain.differences.join(", ")}</code>
                        </p>
                      )}
                      {organise && !circle.chainId && (
                        <form
                          className="inline-form"
                          onSubmit={(event) => {
                            event.preventDefault();
                            mutate("/chain", {
                              chainId: new FormData(event.currentTarget).get(
                                "id",
                              ),
                            });
                          }}
                        >
                          <label>
                            {t.chainId}
                            <input
                              name="id"
                              pattern="0x[0-9a-fA-F]{64}"
                              required
                            />
                          </label>
                          <button className="button secondary" disabled={busy}>
                            {t.attachChain}
                          </button>
                        </form>
                      )}
                      <button
                        className="button secondary"
                        onClick={() => show("payment")}
                      >
                        <WalletIcon size={18} />
                        {t.setupPayment}
                      </button>
                    </div>
                  </details>
                )
              }
            />
          )}
          {portal && route.kind === "circles" && (
            <Directory api={api} locale={locale} navigate={navigate} />
          )}
          {!shown && (route.kind === "circles" || route.kind === "home") && (
            <section className="card chooser circle-list">
              <h2>{t.myCircles}</h2>
              {known.length > 0 ? (
                <ul className="saved-list">
                  {known.map((entry) => (
                    <li key={entry.id}>
                      <button
                        className="text-button"
                        onClick={() => navigate(circlePath(entry.id))}
                      >
                        {entry.name}
                        <ArrowRight size={17} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t.noCircles}</p>
              )}
              <div className="inline-actions">
                <button
                  className="button secondary"
                  onClick={() => navigate("/sample")}
                >
                  {t.openSample}
                </button>
                {!session && !account?.supported && (
                  <button
                    className="button primary"
                    onClick={() => show("wallet")}
                  >
                    {t.connect}
                    <ArrowRight size={16} />
                  </button>
                )}
              </div>
            </section>
          )}
          {!shown &&
            route.kind === "new" &&
            (session || account?.supported ? (
              <CreateForm
                t={t}
                listingLabel={
                  portal
                    ? vi
                      ? "Công khai tên vòng, điều khoản và địa chỉ chủ vòng để mọi người có thể xin tham gia."
                      : "List the circle name, terms and organiser address publicly so anyone can request to join."
                    : undefined
                }
                lockHash={knownLock}
                busy={busy}
                submit={createCircle}
              />
            ) : (
              <section className="card chooser">
                <h2>{t.connectTitle}</h2>
                <p>{t.connectDescription}</p>
                <button
                  className="button primary"
                  onClick={() => show("wallet")}
                >
                  {t.connect}
                  <ArrowRight size={16} />
                </button>
              </section>
            ))}
          {!shown && inviteToken && invitationValue && (
            <section className="card join-card">
              <span className="stat-icon teal">
                <UsersRound size={21} />
              </span>
              <h2>{invitationValue.name}</h2>
              {listing && (
                <p>
                  {availability(listing, vi)} · {listing.approved}/
                  {listing.params.n} {t.members} · {cadence(listing.period, vi)}
                </p>
              )}
              {(!listing ||
                (listing.status === "forming" &&
                  listing.approved < listing.params.n)) && <p>{t.joinTerms}</p>}
              <dl className="key-values">
                <div>
                  <dt>{t.perMember}</dt>
                  <dd>
                    {totalText(
                      invitationValue.params.contribution,
                      asset,
                      locale,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{t.baseDeposit}</dt>
                  <dd>
                    {totalText(
                      invitationValue.params.baseDeposit,
                      asset,
                      locale,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{t.circleMembers}</dt>
                  <dd>{invitationValue.params.n}</dd>
                </div>
                <div>
                  <dt>{t.organiser}</dt>
                  <dd>{shortAddress(invitationValue.organiser.address)}</dd>
                </div>
              </dl>
              {listing &&
                !known.some((entry) => entry.id === listing.id) &&
                account?.address !== listing.organiser.address && (
                  <button
                    className="text-button"
                    onClick={() => navigate(circlePath(listing.id))}
                  >
                    {vi
                      ? "Đã đăng ký? Xem trạng thái của bạn"
                      : "Already applied? View your status"}
                  </button>
                )}
              {listing &&
              (account?.address === listing.organiser.address ||
                known.some((entry) => entry.id === listing.id)) ? (
                <button
                  className="button primary"
                  onClick={() => navigate(circlePath(listing.id))}
                >
                  {t.yourCircle}
                  <ArrowRight size={17} />
                </button>
              ) : listing &&
                (listing.status !== "forming" ||
                  listing.approved >= listing.params.n) ? null : (
                <form onSubmit={joinCircle}>
                  <label className="check-label">
                    <input type="checkbox" required />
                    {t.acceptTerms}
                  </label>
                  <button className="button primary" disabled={busy}>
                    {!session
                      ? t.connect
                      : !connection
                        ? t.setupPayment
                        : t.signJoin}
                    <ArrowRight size={17} />
                  </button>
                </form>
              )}
            </section>
          )}
          {!shown &&
            circleId &&
            (!session ? (
              <section className="card chooser">
                <h2>{t.connectTitle}</h2>
                <p>{t.connectDescription}</p>
                <button
                  className="button primary"
                  onClick={() => show("wallet")}
                >
                  {t.connect}
                  <ArrowRight size={16} />
                </button>
              </section>
            ) : savedMembership ? (
              <section className="card chooser">
                <h2>
                  {savedMembership.decision === "rejected"
                    ? t.declined
                    : t.pendingApproval}
                </h2>
                <p>
                  {savedMembership.decision === "rejected"
                    ? t.joinDeclined
                    : t.joinWaiting}
                </p>
                <button
                  className="button secondary"
                  onClick={() => void refresh()}
                >
                  <RefreshCw size={16} />
                  {t.refresh}
                </button>
              </section>
            ) : (
              !readError && (
                <p className="loading" role="status">
                  {t.loading}
                </p>
              )
            ))}
          {!shown &&
            (preview || (inviteToken && !invitationValue && !readError)) && (
              <p className="loading" role="status">
                {t.loading}
              </p>
            )}
          <button
            className="mobile-help text-button"
            onClick={() => show("help")}
          >
            <CircleHelp size={17} />
            {t.help}
          </button>
        </main>
        {!portal && mobileNav}
      </div>
      {modal && (
        <ModalFrame
          t={t}
          close={() => {
            pendingCreate.current = null;
            setModal(null);
          }}
          title={
            {
              wallet: sampleOnly ? t.sample : t.connectTitle,
              invite: t.inviteLink,
              charge: preview ? t.samplePayTitle : t.confirmPayment,
              request: t.reviewRequest,
              draw: t.drawHeading,
              help: t.tipsHeading,
              payment: t.paymentSetup,
              notifications: t.notifications,
            }[modal]
          }
        >
          {modal === "wallet" && sampleOnly && (
            <p>
              {locale === "vi"
                ? "Đây là bản dùng thử với tiền mẫu. Kết nối ví và giao dịch Testnet chưa được bật trên trang này."
                : "This site uses sample funds. Wallet sign-in and Testnet transfers are not enabled here."}
            </p>
          )}
          {modal === "wallet" && !sampleOnly && (
            <>
              {session ? (
                <>
                  <p>{shortAddress(session.wallet.address)}</p>
                  <div className="modal-actions">
                    <button
                      className="button secondary"
                      onClick={() => show("payment")}
                    >
                      {t.setupPayment}
                    </button>
                    <button className="button primary" onClick={signOut}>
                      {t.signOut}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p>
                    {challenge ? t.confirmDescription : t.connectDescription}
                  </p>
                  {account && challenge && (
                    <pre
                      style={{
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                        fontSize: 12,
                      }}
                    >
                      {challenge.message}
                    </pre>
                  )}
                  <button
                    className="button primary full"
                    onClick={signIn}
                    disabled={busy}
                  >
                    <WalletIcon size={18} />
                    {busy ? t.loading : challenge ? t.confirmSignIn : t.connect}
                  </button>
                </>
              )}
            </>
          )}
          {modal === "invite" && (
            <>
              <p>{t.inviteReady}</p>
              {inviteUrl ? (
                <div className="copy-box">
                  <input value={inviteUrl} readOnly aria-label={t.inviteLink} />
                  <button
                    className="button primary"
                    onClick={() => copyText(inviteUrl)}
                  >
                    <CopyIcon size={17} />
                    {t.copy}
                  </button>
                </div>
              ) : (
                busy && <p role="status">{t.loading}</p>
              )}
            </>
          )}
          {modal === "help" && (
            <>
              <p>{t.tips}</p>
              <button
                className="button secondary"
                onClick={() => {
                  setModal(null);
                  navigate("/sample");
                }}
              >
                {t.openSample}
                <ArrowRight size={17} />
              </button>
            </>
          )}
          {modal === "notifications" && (
            <>
              {reminders.length ? (
                <ul className="notice-list">
                  {reminders.map((item) => (
                    <li key={item.id}>
                      <Clock3 size={17} />
                      <strong>{t.reminder}</strong>
                      <time>{dateText(item.at, locale)}</time>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t.noReminders}</p>
              )}
            </>
          )}
          {modal === "charge" && shown && (
            <>
              <p>{preview ? t.samplePayBody : t.payHint}</p>
              <dl className="key-values">
                <div>
                  <dt>{t.contribution}</dt>
                  <dd>{totalText(shown.params.contribution, asset, locale)}</dd>
                </div>
                {!preview && (
                  <div>
                    <dt>
                      {locale === "vi"
                        ? "Phí mạng tối đa"
                        : "Maximum network fee"}
                    </dt>
                    <dd>{totalText(routingFeeCap, asset, locale)}</dd>
                  </div>
                )}
              </dl>
              <button
                className="button primary full"
                onClick={pay}
                disabled={busy}
              >
                {busy ? t.loading : t.confirm}
                <ArrowRight size={17} />
              </button>
            </>
          )}
          {modal === "request" && quote && (
            <>
              <p>{t.requestHint}</p>
              <dl className="key-values">
                <div>
                  <dt>{t.fee}</dt>
                  <dd>{totalText(quote.fee, asset, locale)}</dd>
                </div>
                <div>
                  <dt>{t.feeToPool}</dt>
                  <dd>{totalText(quote.poolCut, asset, locale)}</dd>
                </div>
                <div>
                  <dt>{t.feeToProvider}</dt>
                  <dd>{totalText(quote.lpCut, asset, locale)}</dd>
                </div>
                <div>
                  <dt>{t.depositRequired}</dt>
                  <dd>{totalText(quote.required, asset, locale)}</dd>
                </div>
                <div>
                  <dt>{t.depositTopUp}</dt>
                  <dd>{totalText(quote.topUp, asset, locale)}</dd>
                </div>
              </dl>
              <button
                className="button primary full"
                onClick={requestTurn}
                disabled={busy}
              >
                {busy ? t.loading : t.requestTurn}
                <ArrowRight size={17} />
              </button>
            </>
          )}
          {modal === "draw" && shown && round && (
            <>
              <p>{round.seed ? t.drawExplanation : t.drawNotReady}</p>
              {round.seed && (
                <>
                  <dl className="key-values">
                    <div>
                      <dt>{t.receiver}</dt>
                      <dd>
                        {shown.applicants
                          .filter((entry) => entry.index === round.winner)
                          .map((entry) => displayName(entry, preview, t))
                          .join("")}
                      </dd>
                    </div>
                    <div>
                      <dt>{t.requestCount}</dt>
                      <dd>{round.requests.length}</dd>
                    </div>
                  </dl>
                  {!round.requests.length && <p>{t.fallbackDraw}</p>}
                  <button
                    className="button primary full"
                    onClick={() =>
                      operate(async () =>
                        setCheckedDraw(await verifyDraw(shown, round)),
                      )
                    }
                    disabled={busy}
                  >
                    <ShieldCheck size={17} />
                    {t.drawCheck}
                  </button>
                  {checkedDraw !== null && (
                    <p
                      className={`notice ${checkedDraw ? "success" : "error"}`}
                      role="status"
                    >
                      {checkedDraw ? t.drawValid : t.drawMismatch}
                    </p>
                  )}
                  <details className="technical compact-details">
                    <summary>{t.technical}</summary>
                    <div className="tech-content">
                      <div>
                        {t.commitment}
                        <code>{round.commit}</code>
                      </div>
                      <div>
                        {t.seed}
                        <code>{round.seed}</code>
                      </div>
                      {round.drawTranscript && (
                        <div>
                          {t.drawTranscript}
                          <code>{round.drawTranscript}</code>
                        </div>
                      )}
                      {round.drawProof &&
                        round.winner !== null &&
                        round.attempt === 1 && (
                          <div>
                            {t.drawProof}
                            <code>{`0x03${round.winner.toString(16).padStart(2, "0")}${round.drawProof.slice(2)}`}</code>
                          </div>
                        )}
                      <ul>
                        {round.requests.map((item) => (
                          <li key={item.memberIndex}>
                            {t.member} {item.memberIndex + 1}
                            <code>{item.signature}</code>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </details>
                </>
              )}
            </>
          )}
          {modal === "payment" && (
            <PaymentSetup
              locale={locale}
              t={t}
              asset={asset}
              connection={connection}
              starting={starting}
              configured={payments.configured}
              busy={busy}
              session={session}
              open={startPayment}
              copyText={copyText}
              signIn={() => show("wallet")}
              fund={(amount) =>
                operate(async () => {
                  setConnection(
                    await payments.call("fund", {
                      asset,
                      amount: parseAmount(amount).toString(),
                    }),
                  );
                })
              }
            />
          )}
          {feedback && (
            <p
              className={`notice ${feedback.kind}`}
              role={feedback.kind === "error" ? "alert" : "status"}
            >
              {feedback.text}
            </p>
          )}
        </ModalFrame>
      )}
    </div>
  );
}

function CreateForm({
  listingLabel,
  t,
  lockHash,
  submit,
  busy,
}: {
  t: Copy;
  listingLabel?: string;
  lockHash: string;
  submit: (event: FormEvent<HTMLFormElement>) => void;
  busy: boolean;
}) {
  return (
    <section className="card create-card">
      <p>{t.createHint}</p>
      <p>{t.firstRound}</p>
      <form onSubmit={submit}>
        <label>
          {t.name}
          <input
            name="name"
            maxLength={120}
            required
            autoComplete="off"
            autoFocus
          />
        </label>
        <div className="form-grid">
          <label>
            {t.size}
            <input
              name="size"
              type="number"
              min="5"
              max="20"
              defaultValue="5"
              required
            />
          </label>
          <label>
            {t.asset}
            <select
              name="asset"
              defaultValue={listingLabel || router?.publicRouter ? CKB : RUSD}
            >
              {!router?.publicRouter && <option value={RUSD}>RUSD</option>}
              <option value={CKB}>CKB</option>
            </select>
          </label>
          <label>
            {t.fee}
            <select name="feeRate" defaultValue={listingLabel ? "0" : "1000"}>
              <option value="1000">10%</option>
              <option value="0">0% · CKB Testnet</option>
            </select>
          </label>
          <label>
            {t.contribution}
            <input
              name="contribution"
              inputMode="decimal"
              defaultValue="100"
              required
            />
          </label>
          <label>
            {t.bond}
            <input
              name="bond"
              inputMode="decimal"
              defaultValue="500"
              required
            />
          </label>
          <label>
            {t.periodDays}
            <input
              name="period"
              type="number"
              min="1"
              max="365"
              defaultValue="1"
              required
            />
          </label>
          <label>
            {t.paymentHours}
            <input
              name="window"
              type="number"
              min="1"
              max="72"
              defaultValue="2"
              required
            />
          </label>
        </div>
        <details className="technical compact-details">
          <summary>{t.organiserDefaults}</summary>
          <div className="form-grid tech-content">
            <label>
              {t.baseDeposit}
              <input name="base" inputMode="decimal" />
            </label>
            <label>
              {t.commission}
              <input name="commission" inputMode="decimal" defaultValue="0" />
            </label>
            <label>
              {t.requestMinutes}
              <input
                name="requests"
                type="number"
                min="1"
                max="1440"
                defaultValue="10"
                required
              />
            </label>
            <label>
              {t.reviewMinutes}
              <input
                name="review"
                type="number"
                min="0"
                max="1440"
                defaultValue="60"
                required
              />
            </label>
            <label className="wide">
              {t.liquidity}
              <input
                name="liquidity"
                defaultValue={lockHash}
                pattern="0x[0-9a-fA-F]{64}"
                required
              />
            </label>
          </div>
        </details>
        {listingLabel && (
          <label className="check-label">
            <input type="checkbox" defaultChecked name="listed" />
            {listingLabel}
          </label>
        )}
        <button className="button primary" disabled={busy}>
          {busy ? t.loading : t.create}
          <ArrowRight size={17} />
        </button>
      </form>
    </section>
  );
}

function PaymentSetup({
  locale,
  t,
  asset,
  connection,
  starting,
  configured,
  busy,
  open,
  fund,
  copyText,
  signIn,
  session,
}: {
  locale: Locale;
  t: Copy;
  asset: string;
  connection: Connection | null;
  starting: boolean;
  configured: boolean;
  busy: boolean;
  open(): void;
  fund(amount: string): void;
  copyText(value: string): void;
  signIn(): void;
  session: Session | null;
}) {
  const phase = connection?.phase;
  if (!session)
    return (
      <>
        <p>{t.accountError}</p>
        <button className="button primary full" onClick={signIn}>
          {t.connect}
        </button>
      </>
    );
  if (!configured) return <p role="status">{t.paymentConfig}</p>;
  const publicRouter = router?.publicRouter === true;
  if (publicRouter && asset !== CKB)
    return (
      <p role="status">
        {locale === "vi"
          ? "Router công khai hiện hỗ trợ vòng CKB Testnet. Hãy chọn CKB khi tạo vòng."
          : "Public routing is enabled for CKB Testnet circles. Select CKB when creating a circle."}
      </p>
    );
  return (
    <>
      <p role="status">
        {starting
          ? t.paymentStarting
          : phase === "ready"
            ? t.paymentReady
            : phase === "opening"
              ? t.paymentConnecting
              : phase === "connected"
                ? t.paymentConnected
                : t.paymentOffline}
      </p>
      <p>{t.paymentTabHint}</p>
      {publicRouter && <p>Fiber Testnet · {router?.name} · WSS</p>}
      {connection ? (
        <>
          {connection.local !== undefined &&
            connection.remote !== undefined && (
              <dl className="key-values">
                <div>
                  <dt>{t.localBalance}</dt>
                  <dd>{totalText(connection.local, asset, locale)}</dd>
                </div>
                <div>
                  <dt>{t.remoteBalance}</dt>
                  <dd>{totalText(connection.remote, asset, locale)}</dd>
                </div>
              </dl>
            )}
          <label>{t.fundingAddress}</label>
          <div className="copy-box">
            <input
              value={connection.fundingAddress}
              readOnly
              aria-label={t.fundingAddress}
            />
            <button
              className="button secondary"
              onClick={() => copyText(connection.fundingAddress)}
            >
              <CopyIcon size={16} />
              {t.copy}
            </button>
          </div>
          {phase === "connected" && (
            <form
              className="inline-form"
              onSubmit={(event) => {
                event.preventDefault();
                const field = event.currentTarget.elements.namedItem(
                  "amount",
                ) as HTMLInputElement;
                try {
                  if (
                    fundingAllowed(
                      asset,
                      parseAmount(field.value),
                      publicRouter,
                    )
                  ) {
                    fund(field.value);
                    return;
                  }
                } catch {
                  /* Show the same validation message for malformed input. */
                }
                field.setCustomValidity(t.invalidAmount);
                field.reportValidity();
              }}
            >
              <p className="wide">
                {publicRouter
                  ? locale === "vi"
                    ? "Mở kênh cần ít nhất 500 CKB Testnet và thêm phí giao dịch. Một phần số tiền sẽ được giữ lại làm dự trữ."
                    : "Open a channel with at least 500 Testnet CKB plus transaction fees. Part of the funding is reserved."
                  : t.needsFunding}
              </p>
              <label>
                {t.fundingAmount} ({assetLabel(asset)})
                <input
                  name="amount"
                  inputMode="decimal"
                  onInput={(e) => e.currentTarget.setCustomValidity("")}
                  defaultValue={
                    publicRouter ? "500" : asset === CKB ? "200" : "20"
                  }
                  required
                />
              </label>
              <button className="button primary" disabled={busy}>
                {t.openPaymentLink}
                <ArrowRight size={17} />
              </button>
            </form>
          )}
        </>
      ) : (
        <button className="button primary full" onClick={open} disabled={busy}>
          <ExternalLink size={17} />
          {t.setupPayment}
        </button>
      )}
    </>
  );
}
