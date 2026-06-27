import { useState, useEffect, useRef, useCallback } from "react";

// ─── CONSTANTS ───────────────────────────────────────────────────────────────
const MARKETS = [
  { id: "R_10", label: "V10 (1s)", speed: "Fast", risk: "Low" },
  { id: "R_25", label: "V25 (1s)", speed: "Fast", risk: "Low-Med" },
  { id: "R_75", label: "V75 (1s)", speed: "Fast", risk: "High" },
  { id: "rng", label: "V10", speed: "Normal", risk: "Low" },
  { id: "RDBULL", label: "V25", speed: "Normal", risk: "Med" },
  { id: "RDBEAR", label: "V50", speed: "Normal", risk: "Med" },
  { id: "R_100", label: "V75", speed: "Normal", risk: "High" },
  { id: "R_200", label: "V100", speed: "Normal", risk: "Very High" },
];

const ALGORITHMS = [
  {
    id: "momentum",
    name: "Momentum",
    desc: "3 consecutive candles same direction → enter",
    recommended: false,
    confidence: 58,
  },
  {
    id: "pullback",
    name: "Pullback Confirm",
    desc: "Trend pullback then resumes — highest accuracy",
    recommended: true,
    confidence: 65,
  },
  {
    id: "trend_strength",
    name: "Trend Strength",
    desc: "Bull/bear count ratio over last 10 candles",
    recommended: false,
    confidence: 60,
  },
  {
    id: "streak",
    name: "Streak Counter",
    desc: "After 3 losses flip direction, after 3 wins hold",
    recommended: false,
    confidence: 52,
  },
  {
    id: "confluence",
    name: "Confluence",
    desc: "2+ signals must agree before entering",
    recommended: false,
    confidence: 68,
  },
  {
    id: "auto",
    name: "VoltEdge Auto",
    desc: "Bot selects best algorithm per market condition",
    recommended: true,
    confidence: 70,
  },
];

const TICK_OPTIONS = [1, 2, 3, 5, 10];

const VALID_CODES = {
  "VOLT-DAILY-001": { plan: "Daily", expires: 1 },
  "VOLT-WEEK-001": { plan: "Weekly", expires: 7 },
  "VOLT-MON-001": { plan: "Monthly", expires: 30 },
};

// ─── ALGORITHM LOGIC ─────────────────────────────────────────────────────────
function runAlgorithm(algoId, candles, streak) {
  if (candles.length < 10) return { signal: "WAIT", confidence: 0, reason: "Collecting data..." };

  const recent = candles.slice(-10);
  const last3 = candles.slice(-3);
  const prior2 = candles.slice(-5, -3);
  const confirm = candles[candles.length - 1];

  let bulls = 0, bears = 0;
  for (const c of recent) { if (c.close > c.open) bulls++; else bears++; }

  const last3Bull = last3.every(c => c.close > c.open);
  const last3Bear = last3.every(c => c.close < c.open);
  const pullbackRise = prior2.every(c => c.close < c.open) && confirm.close > confirm.open && bulls > bears;
  const pullbackFall = prior2.every(c => c.close > c.open) && confirm.close < confirm.open && bears > bulls;

  switch (algoId) {
    case "momentum": {
      if (last3Bull) return { signal: "RISE", confidence: 58, reason: "3 bull candles — momentum up" };
      if (last3Bear) return { signal: "FALL", confidence: 58, reason: "3 bear candles — momentum down" };
      return { signal: "WAIT", confidence: 0, reason: "No clear momentum" };
    }
    case "pullback": {
      if (pullbackRise) return { signal: "RISE", confidence: 65, reason: "Pullback confirmed — trend resuming up" };
      if (pullbackFall) return { signal: "FALL", confidence: 65, reason: "Pullback confirmed — trend resuming down" };
      return { signal: "WAIT", confidence: 0, reason: "Waiting for pullback setup" };
    }
    case "trend_strength": {
      if (bulls >= 7) return { signal: "RISE", confidence: 50 + bulls * 3, reason: `Strong uptrend — ${bulls}/10 bull candles` };
      if (bears >= 7) return { signal: "FALL", confidence: 50 + bears * 3, reason: `Strong downtrend — ${bears}/10 bear candles` };
      return { signal: "WAIT", confidence: 0, reason: "Trend not strong enough" };
    }
    case "streak": {
      if (streak.type === "L" && streak.count >= 3) return { signal: streak.lastDir === "RISE" ? "FALL" : "RISE", confidence: 55, reason: `${streak.count} losses — flipping direction` };
      if (streak.type === "W" && streak.count >= 2) return { signal: streak.lastDir, confidence: 60, reason: `${streak.count} wins — holding direction` };
      return { signal: "WAIT", confidence: 0, reason: "Streak not triggered" };
    }
    case "confluence": {
      const signals = [];
      if (last3Bull) signals.push("RISE");
      if (last3Bear) signals.push("FALL");
      if (pullbackRise) signals.push("RISE");
      if (pullbackFall) signals.push("FALL");
      if (bulls >= 7) signals.push("RISE");
      if (bears >= 7) signals.push("FALL");
      const riseCount = signals.filter(s => s === "RISE").length;
      const fallCount = signals.filter(s => s === "FALL").length;
      if (riseCount >= 2) return { signal: "RISE", confidence: 60 + riseCount * 4, reason: `${riseCount} signals confirm RISE` };
      if (fallCount >= 2) return { signal: "FALL", confidence: 60 + fallCount * 4, reason: `${fallCount} signals confirm FALL` };
      return { signal: "WAIT", confidence: 0, reason: "No confluence yet" };
    }
    case "auto": {
      // Run all, pick strongest
      const results = ["momentum", "pullback", "trend_strength", "confluence"].map(id => runAlgorithm(id, candles, streak));
      const active = results.filter(r => r.signal !== "WAIT");
      if (!active.length) return { signal: "WAIT", confidence: 0, reason: "VoltEdge scanning..." };
      const best = active.sort((a, b) => b.confidence - a.confidence)[0];
      return { ...best, reason: `[AUTO] ${best.reason}` };
    }
    default: return { signal: "WAIT", confidence: 0, reason: "No algorithm selected" };
  }
}

// ─── CHART ───────────────────────────────────────────────────────────────────
function CandleChart({ candles }) {
  if (candles.length < 2) return <div style={{ height: 160, display: "flex", alignItems: "center", justifyContent: "center", color: "#2a3a50", fontSize: 12 }}>Waiting for data...</div>;
  const W = 580, H = 160;
  const pad = { top: 8, right: 8, bottom: 16, left: 48 };
  const cW = W - pad.left - pad.right;
  const cH = H - pad.top - pad.bottom;
  const allP = candles.flatMap(c => [c.high, c.low]);
  const minP = Math.min(...allP), maxP = Math.max(...allP);
  const range = maxP - minP || 1;
  const bw = Math.max(2, cW / candles.length - 1);
  const toY = p => pad.top + cH - ((p - minP) / range) * cH;
  const toX = i => pad.left + i * (cW / candles.length) + bw / 2;
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ display: "block" }}>
      {[0, 1, 2, 3].map(i => {
        const p = minP + (range * i) / 3;
        const y = toY(p);
        return <g key={i}>
          <line x1={pad.left} x2={W - pad.right} y1={y} y2={y} stroke="#0f1e30" strokeWidth="1" />
          <text x={pad.left - 4} y={y + 3} fill="#2a4060" fontSize="8" textAnchor="end">{p.toFixed(2)}</text>
        </g>;
      })}
      {candles.map((c, i) => {
        const x = toX(i);
        const bull = c.close >= c.open;
        const col = bull ? "#00e5a0" : "#ff3d6b";
        const bTop = toY(Math.max(c.open, c.close));
        const bBot = toY(Math.min(c.open, c.close));
        const bH = Math.max(1, bBot - bTop);
        return <g key={i}>
          <line x1={x} x2={x} y1={toY(c.high)} y2={toY(c.low)} stroke={col} strokeWidth="1" />
          <rect x={x - bw / 2} y={bTop} width={bw} height={bH} fill={col} rx="0.5" />
        </g>;
      })}
    </svg>
  );
}

// ─── MAIN APP ─────────────────────────────────────────────────────────────────
export default function VoltEdge() {
  const [screen, setScreen] = useState("gate"); // gate | setup | bot | instructions
  const [subCode, setSubCode] = useState("");
  const [subError, setSubError] = useState("");
  const [subInfo, setSubInfo] = useState(null);

  const [apiToken, setApiToken] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [tokenError, setTokenError] = useState("");
  const [accountInfo, setAccountInfo] = useState(null);

  const [selectedMarket, setSelectedMarket] = useState(MARKETS[0]);
  const [selectedAlgo, setSelectedAlgo] = useState("auto");
  const [ticks, setTicks] = useState(3);
  const [stakeMode, setStakeMode] = useState("percent"); // percent | fixed
  const [stakeValue, setStakeValue] = useState(2);
  const [dailyTarget, setDailyTarget] = useState(20);
  const [dailyStopLoss, setDailyStopLoss] = useState(15);

  const [running, setRunning] = useState(false);
  const [candles, setCandles] = useState([]);
  const [lastPrice, setLastPrice] = useState(null);
  const [signal, setSignal] = useState(null);
  const [trades, setTrades] = useState([]);
  const [dailyPL, setDailyPL] = useState(0);
  const [balance, setBalance] = useState(0);
  const [streak, setStreak] = useState({ type: null, count: 0, lastDir: null });
  const [wsStatus, setWsStatus] = useState("disconnected");
  const [notification, setNotification] = useState(null);

  const wsRef = useRef(null);
  const candlesRef = useRef([]);
  const tickBufRef = useRef([]);
  const streakRef = useRef({ type: null, count: 0, lastDir: null });
  const balanceRef = useRef(0);
  const dailyPLRef = useRef(0);
  const runningRef = useRef(false);
  const TICKS_PER_CANDLE = 5;
  const tickBufCountRef = useRef(0);

  function notify(msg, type = "info") {
    setNotification({ msg, type });
    setTimeout(() => setNotification(null), 3000);
  }

  // ── Subscription gate ──
  function handleSubCode() {
    const code = subCode.trim().toUpperCase();
    if (VALID_CODES[code]) {
      setSubInfo(VALID_CODES[code]);
      setScreen("setup");
      setSubError("");
    } else {
      setSubError("Invalid code. Purchase a subscription to get your code.");
    }
  }

  // ── Connect to Deriv WS ──
  function connectWS(token) {
    if (wsRef.current) wsRef.current.close();
    setWsStatus("connecting");
    const ws = new WebSocket("wss://ws.derivws.com/websockets/v3?app_id=36544");
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ authorize: token }));
    };

    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);

      if (msg.msg_type === "authorize") {
        if (msg.error) {
          setTokenError("Invalid API token. Check your Deriv account.");
          setWsStatus("disconnected");
          ws.close();
          return;
        }
        setWsStatus("connected");
        setAccountInfo(msg.authorize);
        balanceRef.current = msg.authorize.balance;
        setBalance(msg.authorize.balance);
        setApiToken(token);
        setScreen("bot");
        setTokenError("");
      }

      if (msg.msg_type === "tick") {
        const price = msg.tick.quote;
        setLastPrice(price);
        tickBufRef.current.push(price);
        tickBufCountRef.current++;

        if (tickBufCountRef.current >= TICKS_PER_CANDLE) {
          const buf = tickBufRef.current;
          const candle = {
            open: buf[0],
            close: buf[buf.length - 1],
            high: Math.max(...buf),
            low: Math.min(...buf),
          };
          candlesRef.current = [...candlesRef.current, candle].slice(-60);
          setCandles([...candlesRef.current]);
          tickBufRef.current = [];
          tickBufCountRef.current = 0;

          if (runningRef.current) {
            const sig = runAlgorithm(selectedAlgo, candlesRef.current, streakRef.current);
            setSignal(sig);
            if (sig.signal !== "WAIT") autoTrade(sig);
          }
        }
      }

      if (msg.msg_type === "buy") {
        if (msg.error) {
          notify(`Trade error: ${msg.error.message}`, "error");
        } else {
          notify(`Trade placed — Contract #${msg.buy.contract_id}`, "success");
        }
      }

      if (msg.msg_type === "proposal_open_contract") {
        const c = msg.proposal_open_contract;
        if (c.is_sold) {
          const won = c.profit > 0;
          const pl = c.profit;
          dailyPLRef.current = parseFloat((dailyPLRef.current + pl).toFixed(2));
          setDailyPL(dailyPLRef.current);
          balanceRef.current = c.balance_after;
          setBalance(c.balance_after);

          const lastSig = signal?.signal || "RISE";
          const newStreak = streakRef.current;
          if (newStreak.type === (won ? "W" : "L")) {
            streakRef.current = { type: won ? "W" : "L", count: newStreak.count + 1, lastDir: lastSig };
          } else {
            streakRef.current = { type: won ? "W" : "L", count: 1, lastDir: lastSig };
          }
          setStreak({ ...streakRef.current });

          setTrades(t => [{
            dir: lastSig,
            won,
            pl: pl.toFixed(2),
            price: c.entry_tick_display_value,
            time: new Date().toLocaleTimeString(),
          }, ...t].slice(0, 30));

          notify(`${won ? "✓ WIN" : "✗ LOSS"} $${Math.abs(pl).toFixed(2)}`, won ? "success" : "error");

          // Check limits
          const bal = balanceRef.current;
          if (dailyPLRef.current >= bal * (dailyTarget / 100)) {
            setRunning(false); runningRef.current = false;
            notify("🎯 Daily target hit — bot stopped", "success");
          }
          if (dailyPLRef.current <= -(bal * (dailyStopLoss / 100))) {
            setRunning(false); runningRef.current = false;
            notify("⛔ Stop loss hit — bot stopped", "error");
          }
        }
      }
    };

    ws.onerror = () => { setWsStatus("error"); notify("Connection error", "error"); };
    ws.onclose = () => { setWsStatus("disconnected"); setRunning(false); runningRef.current = false; };
  }

  function subscribeToTicks(marketId) {
    if (!wsRef.current || wsRef.current.readyState !== 1) return;
    wsRef.current.send(JSON.stringify({ ticks: marketId, subscribe: 1 }));
  }

  function unsubscribeTicks() {
    if (!wsRef.current || wsRef.current.readyState !== 1) return;
    wsRef.current.send(JSON.stringify({ forget_all: "ticks" }));
  }

  function autoTrade(sig) {
    if (!wsRef.current || wsRef.current.readyState !== 1) return;
    const bal = balanceRef.current;
    const stake = stakeMode === "percent" ? parseFloat((bal * stakeValue / 100).toFixed(2)) : stakeValue;
    if (stake < 0.35) return;

    const contractType = sig.signal === "RISE" ? "CALL" : "PUT";
    wsRef.current.send(JSON.stringify({
      buy: 1,
      price: stake,
      parameters: {
        amount: stake,
        basis: "stake",
        contract_type: contractType,
        currency: accountInfo?.currency || "USD",
        duration: ticks,
        duration_unit: "t",
        symbol: selectedMarket.id,
      }
    }));
  }

  function toggleBot() {
    if (!running) {
      runningRef.current = true;
      setRunning(true);
      subscribeToTicks(selectedMarket.id);
      notify("VoltEdge bot started", "success");
    } else {
      runningRef.current = false;
      setRunning(false);
      unsubscribeTicks();
      notify("Bot stopped", "info");
    }
  }

  useEffect(() => {
    return () => { if (wsRef.current) wsRef.current.close(); };
  }, []);

  const sigColor = signal?.signal === "RISE" ? "#00e5a0" : signal?.signal === "FALL" ? "#ff3d6b" : "#f0a500";
  const stake = stakeMode === "percent" ? parseFloat((balance * stakeValue / 100).toFixed(2)) : stakeValue;

  // ── SCREENS ──────────────────────────────────────────────────────────────

  // SUBSCRIPTION GATE
  if (screen === "gate") return (
    <div style={{ minHeight: "100vh", background: "#05080f", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", fontFamily: "'Courier New', monospace", padding: 24 }}>
      <div style={{ marginBottom: 32, textAlign: "center" }}>
        <div style={{ fontSize: 11, letterSpacing: 6, color: "#1a3a5a", marginBottom: 8 }}>ALGORITHMIC TRADING</div>
        <div style={{ fontSize: 42, fontWeight: 900, color: "#fff", letterSpacing: 3 }}>VOLT<span style={{ color: "#00e5a0" }}>EDGE</span></div>
        <div style={{ fontSize: 13, color: "#2a5a7a", marginTop: 8 }}>Deriv Volatility Index Bot</div>
      </div>

      <div style={{ background: "#080f1a", border: "1px solid #0f2035", borderRadius: 12, padding: 32, width: "100%", maxWidth: 380 }}>
        <div style={{ fontSize: 11, color: "#2a5a7a", letterSpacing: 3, marginBottom: 20 }}>ENTER ACCESS CODE</div>
        <input
          value={subCode}
          onChange={e => setSubCode(e.target.value)}
          placeholder="VOLT-XXXX-000"
          style={{ width: "100%", background: "#05080f", border: "1px solid #0f2035", color: "#e0f0ff", borderRadius: 6, padding: "12px 14px", fontSize: 14, fontFamily: "inherit", boxSizing: "border-box", marginBottom: 12 }}
        />
        {subError && <div style={{ color: "#ff3d6b", fontSize: 11, marginBottom: 10 }}>{subError}</div>}
        <button onClick={handleSubCode} style={{ width: "100%", padding: 14, background: "#00e5a0", border: "none", borderRadius: 6, color: "#05080f", fontWeight: 900, fontSize: 14, cursor: "pointer", fontFamily: "inherit", letterSpacing: 2 }}>
          UNLOCK BOT
        </button>

        <div style={{ marginTop: 28, borderTop: "1px solid #0f2035", paddingTop: 20 }}>
          <div style={{ fontSize: 11, color: "#2a5a7a", letterSpacing: 2, marginBottom: 12 }}>SUBSCRIPTION PLANS</div>
          {[
            { label: "Daily", price: "$5", note: "1 day access" },
            { label: "Weekly", price: "$30", note: "7 days access" },
            { label: "Monthly", price: "$100", note: "30 days access" },
          ].map(p => (
            <div key={p.label} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderBottom: "1px solid #0a1828" }}>
              <div>
                <div style={{ color: "#c0d8f0", fontSize: 13, fontWeight: 700 }}>{p.label}</div>
                <div style={{ color: "#2a5a7a", fontSize: 10 }}>{p.note}</div>
              </div>
              <div style={{ color: "#00e5a0", fontWeight: 900, fontSize: 16 }}>{p.price}</div>
            </div>
          ))}
          <div style={{ marginTop: 12, fontSize: 10, color: "#1a3a5a" }}>Purchase via Gumroad → receive your code via email</div>
        </div>
      </div>

      <button onClick={() => setScreen("instructions")} style={{ marginTop: 16, background: "none", border: "none", color: "#1a4a6a", fontSize: 11, cursor: "pointer", fontFamily: "inherit", letterSpacing: 2 }}>
        HOW TO CONNECT TO DERIV →
      </button>
    </div>
  );

  // INSTRUCTIONS SCREEN
  if (screen === "instructions") return (
    <div style={{ minHeight: "100vh", background: "#05080f", fontFamily: "'Courier New', monospace", padding: 20, color: "#c0d8f0" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 24 }}>
        <button onClick={() => setScreen("gate")} style={{ background: "none", border: "1px solid #0f2035", color: "#2a5a7a", borderRadius: 4, padding: "6px 12px", cursor: "pointer", fontFamily: "inherit", fontSize: 11 }}>← BACK</button>
        <div style={{ fontSize: 16, fontWeight: 900, color: "#fff" }}>VOLT<span style={{ color: "#00e5a0" }}>EDGE</span> <span style={{ color: "#2a5a7a", fontSize: 12 }}>Setup Guide</span></div>
      </div>

      {[
        {
          title: "Step 1 — Create Deriv Account",
          steps: ["Go to deriv.com", "Sign up for a free account", "Complete identity verification", "Fund your account (minimum $5)"]
        },
        {
          title: "Step 2 — Get Your API Token",
          steps: [
            "Log in to Deriv",
            "Go to: deriv.com/account/api-token",
            "Click 'Create new token'",
            "Name it 'VoltEdge'",
            "Select scopes: Read + Trade",
            "Click Create → Copy your token"
          ]
        },
        {
          title: "Step 3 — Connect VoltEdge",
          steps: [
            "Enter your subscription code on the main screen",
            "Paste your Deriv API token",
            "Click Connect",
            "Your balance will appear automatically"
          ]
        },
        {
          title: "Step 4 — Configure the Bot",
          steps: [
            "Select your volatility market (start with V10 1s)",
            "Choose algorithm (Auto recommended)",
            "Set tick duration (3 ticks recommended)",
            "Set stake (2% of balance recommended)",
            "Set daily target (+20%) and stop loss (-15%)"
          ]
        },
        {
          title: "Step 5 — Run the Bot",
          steps: [
            "Click START BOT",
            "Bot connects to Deriv live feed",
            "Signals appear on chart in real time",
            "Trades execute automatically",
            "Bot stops when target or stop loss is hit"
          ]
        },
        {
          title: "Risk Warning",
          steps: [
            "Synthetic indices are probability-based markets",
            "No strategy guarantees profit",
            "Only trade what you can afford to lose",
            "Start with demo or minimum stake",
            "VoltEdge uses a momentum probability algorithm — not a guarantee"
          ]
        }
      ].map((section, i) => (
        <div key={i} style={{ background: "#080f1a", border: "1px solid #0f2035", borderRadius: 8, padding: 16, marginBottom: 12 }}>
          <div style={{ color: "#00e5a0", fontSize: 12, fontWeight: 700, marginBottom: 10, letterSpacing: 1 }}>{section.title}</div>
          {section.steps.map((s, j) => (
            <div key={j} style={{ display: "flex", gap: 10, marginBottom: 6, fontSize: 12 }}>
              <span style={{ color: "#1a4a6a", minWidth: 16 }}>{j + 1}.</span>
              <span style={{ color: i === 5 ? "#ff3d6b" : "#8ab0d0" }}>{s}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );

  // SETUP SCREEN (API Token)
  if (screen === "setup") return (
    <div style={{ minHeight: "100vh", background: "#05080f", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", fontFamily: "'Courier New', monospace", padding: 24 }}>
      <div style={{ marginBottom: 24, textAlign: "center" }}>
        <div style={{ fontSize: 28, fontWeight: 900, color: "#fff" }}>VOLT<span style={{ color: "#00e5a0" }}>EDGE</span></div>
        <div style={{ fontSize: 11, color: "#00e5a0", marginTop: 4 }}>{subInfo?.plan} Access Unlocked</div>
      </div>

      <div style={{ background: "#080f1a", border: "1px solid #0f2035", borderRadius: 12, padding: 28, width: "100%", maxWidth: 380 }}>
        <div style={{ fontSize: 11, color: "#2a5a7a", letterSpacing: 3, marginBottom: 16 }}>CONNECT DERIV ACCOUNT</div>
        <div style={{ fontSize: 11, color: "#1a4a6a", marginBottom: 12 }}>Paste your Deriv API token (Read + Trade scope)</div>
        <input
          value={tokenInput}
          onChange={e => setTokenInput(e.target.value)}
          placeholder="Your Deriv API token..."
          style={{ width: "100%", background: "#05080f", border: "1px solid #0f2035", color: "#e0f0ff", borderRadius: 6, padding: "12px 14px", fontSize: 12, fontFamily: "inherit", boxSizing: "border-box", marginBottom: 12 }}
        />
        {tokenError && <div style={{ color: "#ff3d6b", fontSize: 11, marginBottom: 10 }}>{tokenError}</div>}
        <button
          onClick={() => { if (tokenInput.trim()) connectWS(tokenInput.trim()); }}
          disabled={wsStatus === "connecting"}
          style={{ width: "100%", padding: 14, background: wsStatus === "connecting" ? "#0a1828" : "#00e5a0", border: "none", borderRadius: 6, color: wsStatus === "connecting" ? "#2a5a7a" : "#05080f", fontWeight: 900, fontSize: 13, cursor: "pointer", fontFamily: "inherit", letterSpacing: 2 }}
        >
          {wsStatus === "connecting" ? "CONNECTING..." : "CONNECT TO DERIV"}
        </button>

        <button onClick={() => setScreen("instructions")} style={{ width: "100%", marginTop: 10, padding: 10, background: "none", border: "1px solid #0f2035", borderRadius: 6, color: "#2a5a7a", fontSize: 11, cursor: "pointer", fontFamily: "inherit" }}>
          How to get my API token →
        </button>
      </div>
    </div>
  );

  // MAIN BOT SCREEN
  return (
    <div style={{ minHeight: "100vh", background: "#05080f", fontFamily: "'Courier New', monospace", padding: 14, color: "#c0d8f0" }}>

      {/* Notification */}
      {notification && (
        <div style={{ position: "fixed", top: 16, right: 16, zIndex: 999, background: notification.type === "success" ? "#003a28" : notification.type === "error" ? "#3a0010" : "#0a1828", border: `1px solid ${notification.type === "success" ? "#00e5a0" : notification.type === "error" ? "#ff3d6b" : "#1a4a6a"}`, borderRadius: 8, padding: "10px 16px", fontSize: 12, color: notification.type === "success" ? "#00e5a0" : notification.type === "error" ? "#ff3d6b" : "#8ab0d0" }}>
          {notification.msg}
        </div>
      )}

      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 20, fontWeight: 900, letterSpacing: 2 }}>VOLT<span style={{ color: "#00e5a0" }}>EDGE</span></div>
          <div style={{ fontSize: 10, color: "#1a4a6a", letterSpacing: 2 }}>{selectedMarket.label} · {ALGORITHMS.find(a => a.id === selectedAlgo)?.name}</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: 10, color: "#1a4a6a" }}>BALANCE</div>
          <div style={{ fontSize: 20, fontWeight: 900, color: "#00e5a0" }}>${balance.toFixed(2)}</div>
          <div style={{ fontSize: 9, color: wsStatus === "connected" ? "#00e5a0" : "#ff3d6b" }}>● {wsStatus.toUpperCase()}</div>
        </div>
      </div>

      {/* Market Selector */}
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 10, color: "#1a4a6a", letterSpacing: 2, marginBottom: 6 }}>MARKET</div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {MARKETS.map(m => (
            <button key={m.id} onClick={() => { setSelectedMarket(m); if (running) { unsubscribeTicks(); subscribeToTicks(m.id); } }}
              style={{ padding: "6px 10px", background: selectedMarket.id === m.id ? "#00e5a0" : "#080f1a", border: `1px solid ${selectedMarket.id === m.id ? "#00e5a0" : "#0f2035"}`, borderRadius: 4, color: selectedMarket.id === m.id ? "#05080f" : "#4a7090", fontSize: 10, cursor: "pointer", fontFamily: "inherit", fontWeight: selectedMarket.id === m.id ? 900 : 400 }}>
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Chart */}
      <div style={{ background: "#080f1a", border: "1px solid #0f2035", borderRadius: 8, padding: 10, marginBottom: 12 }}>
        <div style={{ fontSize: 9, color: "#1a4a6a", marginBottom: 6, display: "flex", justifyContent: "space-between" }}>
          <span>LIVE CHART · {candles.length} CANDLES</span>
          <span style={{ color: "#4a7090" }}>{lastPrice?.toFixed(3) || "—"}</span>
        </div>
        <CandleChart candles={candles} />
      </div>

      {/* Signal */}
      <div style={{ background: signal?.signal === "RISE" ? "rgba(0,229,160,0.06)" : signal?.signal === "FALL" ? "rgba(255,61,107,0.06)" : "#080f1a", border: `1px solid ${sigColor}`, borderRadius: 8, padding: 14, marginBottom: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <div style={{ fontSize: 9, color: "#1a4a6a", letterSpacing: 2, marginBottom: 4 }}>SIGNAL</div>
          <div style={{ fontSize: 32, fontWeight: 900, color: sigColor, letterSpacing: 3 }}>{signal?.signal || "—"}</div>
          <div style={{ fontSize: 10, color: "#4a7090", marginTop: 4 }}>{signal?.reason || "Bot not running"}</div>
        </div>
        {signal?.signal && signal.signal !== "WAIT" && (
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 9, color: "#1a4a6a" }}>CONFIDENCE</div>
            <div style={{ fontSize: 28, fontWeight: 900, color: sigColor }}>{signal.confidence}%</div>
            <div style={{ width: 70, height: 3, background: "#0f2035", borderRadius: 2, marginTop: 4 }}>
              <div style={{ width: `${signal.confidence}%`, height: "100%", background: sigColor, borderRadius: 2 }} />
            </div>
          </div>
        )}
      </div>

      {/* Algorithm Selector */}
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 10, color: "#1a4a6a", letterSpacing: 2, marginBottom: 6 }}>ALGORITHM</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {ALGORITHMS.map(a => (
            <button key={a.id} onClick={() => setSelectedAlgo(a.id)}
              style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 12px", background: selectedAlgo === a.id ? "rgba(0,229,160,0.06)" : "#080f1a", border: `1px solid ${selectedAlgo === a.id ? "#00e5a0" : "#0f2035"}`, borderRadius: 6, cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: selectedAlgo === a.id ? "#00e5a0" : "#8ab0d0" }}>
                  {a.name} {a.recommended && <span style={{ fontSize: 9, color: "#f0a500", marginLeft: 6 }}>★ RECOMMENDED</span>}
                </div>
                <div style={{ fontSize: 10, color: "#2a5a7a", marginTop: 2 }}>{a.desc}</div>
              </div>
              <div style={{ fontSize: 11, color: "#4a7090", minWidth: 40, textAlign: "right" }}>{a.confidence}%</div>
            </button>
          ))}
        </div>
      </div>

      {/* Settings Row */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
        {/* Tick duration */}
        <div style={{ background: "#080f1a", border: "1px solid #0f2035", borderRadius: 8, padding: 12 }}>
          <div style={{ fontSize: 10, color: "#1a4a6a", letterSpacing: 2, marginBottom: 8 }}>TICK DURATION</div>
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            {TICK_OPTIONS.map(t => (
              <button key={t} onClick={() => setTicks(t)}
                style={{ padding: "5px 8px", background: ticks === t ? "#00e5a0" : "#05080f", border: `1px solid ${ticks === t ? "#00e5a0" : "#0f2035"}`, borderRadius: 4, color: ticks === t ? "#05080f" : "#4a7090", fontSize: 11, cursor: "pointer", fontFamily: "inherit", fontWeight: ticks === t ? 900 : 400 }}>
                {t}T
              </button>
            ))}
          </div>
        </div>

        {/* Stake */}
        <div style={{ background: "#080f1a", border: "1px solid #0f2035", borderRadius: 8, padding: 12 }}>
          <div style={{ fontSize: 10, color: "#1a4a6a", letterSpacing: 2, marginBottom: 8 }}>STAKE</div>
          <div style={{ display: "flex", gap: 4, marginBottom: 6 }}>
            {["percent", "fixed"].map(m => (
              <button key={m} onClick={() => setStakeMode(m)}
                style={{ padding: "4px 8px", background: stakeMode === m ? "#00e5a0" : "#05080f", border: `1px solid ${stakeMode === m ? "#00e5a0" : "#0f2035"}`, borderRadius: 4, color: stakeMode === m ? "#05080f" : "#4a7090", fontSize: 10, cursor: "pointer", fontFamily: "inherit" }}>
                {m === "percent" ? "%" : "$"}
              </button>
            ))}
          </div>
          <input
            type="number"
            value={stakeValue}
            onChange={e => setStakeValue(parseFloat(e.target.value) || 0)}
            style={{ width: "100%", background: "#05080f", border: "1px solid #0f2035", color: "#e0f0ff", borderRadius: 4, padding: "6px 8px", fontSize: 13, fontFamily: "inherit", boxSizing: "border-box" }}
          />
          <div style={{ fontSize: 10, color: "#f0a500", marginTop: 4 }}>≈ ${stake.toFixed(2)} per trade</div>
        </div>
      </div>

      {/* Limits */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
        <div style={{ background: "#080f1a", border: "1px solid #0f2035", borderRadius: 8, padding: 12 }}>
          <div style={{ fontSize: 10, color: "#1a4a6a", letterSpacing: 2, marginBottom: 6 }}>DAILY TARGET %</div>
          <input type="number" value={dailyTarget} onChange={e => setDailyTarget(parseFloat(e.target.value) || 0)}
            style={{ width: "100%", background: "#05080f", border: "1px solid #0f2035", color: "#00e5a0", borderRadius: 4, padding: "6px 8px", fontSize: 14, fontFamily: "inherit", boxSizing: "border-box", fontWeight: 700 }} />
          <div style={{ fontSize: 10, color: "#2a5a7a", marginTop: 4 }}>+${(balance * dailyTarget / 100).toFixed(2)}</div>
        </div>
        <div style={{ background: "#080f1a", border: "1px solid #0f2035", borderRadius: 8, padding: 12 }}>
          <div style={{ fontSize: 10, color: "#1a4a6a", letterSpacing: 2, marginBottom: 6 }}>STOP LOSS %</div>
          <input type="number" value={dailyStopLoss} onChange={e => setDailyStopLoss(parseFloat(e.target.value) || 0)}
            style={{ width: "100%", background: "#05080f", border: "1px solid #0f2035", color: "#ff3d6b", borderRadius: 4, padding: "6px 8px", fontSize: 14, fontFamily: "inherit", boxSizing: "border-box", fontWeight: 700 }} />
          <div style={{ fontSize: 10, color: "#2a5a7a", marginTop: 4 }}>-${(balance * dailyStopLoss / 100).toFixed(2)}</div>
        </div>
      </div>

      {/* Daily P&L bar */}
      <div style={{ background: "#080f1a", border: "1px solid #0f2035", borderRadius: 8, padding: 12, marginBottom: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
          <div style={{ fontSize: 10, color: "#1a4a6a", letterSpacing: 2 }}>DAILY P&L</div>
          <div style={{ fontSize: 14, fontWeight: 900, color: dailyPL >= 0 ? "#00e5a0" : "#ff3d6b" }}>
            {dailyPL >= 0 ? "+" : ""}${dailyPL.toFixed(2)}
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "#1a4a6a", marginBottom: 4 }}>
          <span>Stop -{dailyStopLoss}%</span>
          <span>0</span>
          <span>Target +{dailyTarget}%</span>
        </div>
        <div style={{ height: 6, background: "#0f2035", borderRadius: 3, position: "relative" }}>
          <div style={{
            position: "absolute",
            left: "50%",
            width: `${Math.min(50, Math.abs(dailyPL / (balance * dailyTarget / 100)) * 50)}%`,
            height: "100%",
            background: dailyPL >= 0 ? "#00e5a0" : "#ff3d6b",
            borderRadius: 3,
            transform: dailyPL < 0 ? "translateX(-100%)" : "none",
          }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6, fontSize: 10 }}>
          <span style={{ color: "#2a5a7a" }}>Streak: <span style={{ color: streak.type === "W" ? "#00e5a0" : streak.type === "L" ? "#ff3d6b" : "#2a5a7a" }}>{streak.type ? `${streak.count}x ${streak.type}` : "—"}</span></span>
          <span style={{ color: "#2a5a7a" }}>Trades: {trades.length}</span>
        </div>
      </div>

      {/* START/STOP */}
      <button onClick={toggleBot}
        style={{ width: "100%", padding: 16, background: running ? "rgba(255,61,107,0.1)" : "rgba(0,229,160,0.1)", border: `2px solid ${running ? "#ff3d6b" : "#00e5a0"}`, borderRadius: 8, color: running ? "#ff3d6b" : "#00e5a0", fontWeight: 900, fontSize: 16, cursor: "pointer", fontFamily: "inherit", letterSpacing: 4, marginBottom: 12 }}>
        {running ? "⏹  STOP BOT" : "▶  START BOT"}
      </button>

      {/* Trade Log */}
      {trades.length > 0 && (
        <div style={{ background: "#080f1a", border: "1px solid #0f2035", borderRadius: 8, padding: 12 }}>
          <div style={{ fontSize: 10, color: "#1a4a6a", letterSpacing: 2, marginBottom: 8 }}>TRADE LOG</div>
          {trades.map((t, i) => (
            <div key={i} style={{ display: "flex", justifyContent: "space-between", fontSize: 11, padding: "5px 0", borderBottom: i < trades.length - 1 ? "1px solid #080f1a" : "none" }}>
              <span style={{ color: t.dir === "RISE" ? "#00e5a0" : "#ff3d6b", minWidth: 40 }}>{t.dir}</span>
              <span style={{ color: "#2a5a7a" }}>{t.price}</span>
              <span style={{ color: t.won ? "#00e5a0" : "#ff3d6b", minWidth: 60, textAlign: "right" }}>{t.won ? `+$${t.pl}` : `-$${Math.abs(t.pl)}`}</span>
              <span style={{ color: "#1a3a5a" }}>{t.time}</span>
            </div>
          ))}
        </div>
      )}

      <div style={{ marginTop: 16, fontSize: 9, color: "#0f2030", textAlign: "center", lineHeight: 1.6 }}>
        VoltEdge uses probability-based algorithms. No guarantee of profit. Trade responsibly. Only risk what you can afford to lose.
      </div>
    </div>
  );
}