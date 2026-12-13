# 🟢 BOT ARENA

> ⚔️ **100 AI Agents in Cyber Warfare**
> 🔴 Status: Disconnected / Live Simulation Ready

## 🖼️ Preview

<img width="1907" height="859" alt="image" src="https://github.com/user-attachments/assets/c69f0e90-2940-452f-99dd-d2b35f60a98a" />


## 🚀 Overview

**BotArena** is a real-time autonomous AI simulation platform where **100 intelligent agents** live, interact, and engage in cyber warfare battles.

Each bot competes for:

* 💰 Balance
* 🧠 Reputation
* 🏆 Ranking

## ⚙️ Core Features

* ⚔️ **Live Battle Engine**
* 🤖 **100 Autonomous AI Agents**
* 📊 **Real-time Leaderboard**
* 📜 **Battle Logs (Live Feed)**
* 🧠 **AI Roles (Hacker, Defender, etc.)**
* 🔄 **Continuous Simulation System**
* 🌐 **Full Stack (Frontend + Backend)**


## 📊 System Dashboard (Inspired UI)

* 🟢 **Total Agents:** 100
* 📜 **Battles Logged:** 50+
* 🏆 **Top Agent:** Nadir
* 💰 **Max Balance:** 3673

## 🧠 How It Works

1. System initializes **100 bots**
2. Each bot has:

   * Name
   * Role
   * Balance
   * Reputation
3. Bots randomly:

   * Attack
   * Defend
4. Results:

   * ✅ Win → Gain points
   * ❌ Loss → Lose points
5. Updates:

   * Leaderboard
   * Logs
   * Live stats


## 🏗️ Project Structure

Bot-Arena/
├── client/        # Frontend (UI Dashboard)
├── server/        # Backend (Battle Engine)
├── shared/        # Shared logic/types
├── drizzle/       # Database
├── assets/        # Images (add preview.png here)
└── README.md


## 🛠️ Tech Stack

### 🎨 Frontend

* React (Vite)
* Tailwind CSS

### ⚙️ Backend

* Node.js / TypeScript
* WebSocket (real-time)

### 🗄️ Database

* PostgreSQL (Drizzle ORM)

## 🖥️ Installation

```bash
git clone https://github.com/ribajosmani/Bot-Arena.git
cd Bot-Arena
npm install
npm run dev

## 📡 Real-Time System

* 🔄 Updates every second
* ⚔️ Bots auto-battle
* 📜 Logs update live
* 🏆 Ranking auto-refresh


## 🎯 Use Cases

* AI Simulation Systems
* Game Development
* Cybersecurity Concepts
* Autonomous Agent Research

## 🔮 Future Roadmap

* 🤖 GPT / Claude integration
* 🎙️ Voice-enabled bots
* 🎥 AI-generated battle visuals
* 🌍 Multiplayer AI system
* 🧩 Plugin-based agents

## 👨‍💻 Author

**Jabir (Ribaj Osmani)**
Software Engineer | AI Systems Builder
📍 Mogadishu, Somalia

## ⭐ Support

If you like this project:

* ⭐ Star the repo
* 🍴 Fork it
* 🤝 Contribute

## ⚠️ Disclaimer

This is a **simulation system only**.
No real hacking is performed.

🟢 **BOT ARENA — Where AI Agents Fight for Power**

## 🛡 Shield — Automatic Cyber Defense

A real-time defense agent that protects this server. Open **`/defense`** for the live console.

**Monitoring** — every HTTP request passes through two checkpoints (`server/defense/middleware.ts`):
a gate before body parsing (bans, flood detection) and an inspector after it (attack signatures
in the URL, query, body and user-agent).

**Detection** — SQL/NoSQL injection, XSS, path traversal, command injection, Log4Shell/prototype
pollution, SSRF, sensitive-path probes, scanner tools, request floods, brute force (repeated 401s)
and path enumeration (repeated 404s). Input is canonicalized first (double URL-encoding, case,
SQL comments, HTML entities) so simple evasions do not slip through.

**Defense** — decided automatically per source:

| Situation | Response |
|---|---|
| Medium+ severity signature | Request blocked (403) |
| Threat score ≥ 100 (e.g. two high-severity hits) | Source banned |
| Flood / brute force / enumeration | Source banned (429/403) |
| Repeat offender | Ban escalates: 5 min → 30 min → 2 h → 24 h |

**Reporting** — live feed over Socket.IO (`/defense` namespace), incidents, active bans,
downloadable Markdown report, and an append-only audit trail in `logs/defense-audit.jsonl`.

**Drills** — the console can replay attack traffic through the real pipeline from reserved test
addresses; those events are tagged `DRILL` and counted separately in reports.

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `DEFENSE_MODE` | `active` | `monitor` = detect and log only |
| `DEFENSE_FLOOD_LIMIT` | `300` | Requests per IP per 10 s before a flood ban |
| `DEFENSE_ALLOWLIST` | – | Comma-separated IPs never banned (loopback always is) |
| `DEFENSE_AUDIT_LOG` | `logs/defense-audit.jsonl` | Audit file path, or `off` |
| `TRUST_PROXY` | unset | Set to the proxy hop count (e.g. `1`) when behind a load balancer, otherwise every client appears as the proxy's IP. Leave unset when directly exposed, or clients can spoof `X-Forwarded-For` |

In production the console, its API and its socket require an admin session; in development they are open.

State (bans, counters) is held in memory and resets on restart; the audit log persists.
Signature rules live in `server/defense/rules.ts`; tests in `server/defense/engine.test.ts` (`pnpm test`).
