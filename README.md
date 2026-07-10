# Neon Hearts — Browser Demo (Railway)

A playable browser demo of the Neon Hearts slot with play-money credits. The server ports the Stake Engine math module's rules — 5x3, 20 lines, same paytable and paylines, scatter-triggered free spins (8/12/15), multiplier wilds in free spins, a 100x bonus buy, and the 5,000x win cap — and runs every spin server-side using Node's crypto RNG. Reel strips are demo-tuned to land near the 96.7% RTP target, since the real game's balancing comes from the SDK optimizer's weighted lookup tables, which a live server can't use. Measured over 60,000 test spins this build returns roughly 94% with high volatility (1,000x+ rounds occur). This is a preview tool only: play money, no wagering, balance auto-refills.

## Run locally

`npm install`, then `npm start`, then open http://localhost:3000. Spin with the button or spacebar.

## Deploy to Railway

Push this folder to a GitHub repo, then in Railway choose New Project → Deploy from GitHub repo and select it. Railway auto-detects the Node app from package.json and runs `npm start`, injecting the PORT variable the server already reads. When the deploy finishes, open Settings → Networking → Generate Domain for your public URL. Or use the CLI: `npm i -g @railway/cli`, then `railway login`, `railway init`, `railway up` from this folder.

## Tuning

Demo balance is adjustable through environment variables (Railway → Variables). T_BASE_S, T_BASE_W, and T_BASE_H control extra scatters, wilds, and high symbols injected into the base reels (defaults 2/3/10). T_FREE_S, T_FREE_W, and T_FREE_H do the same for free-spin reels (defaults 1/3/4). T_RETRIG_MIN sets the scatter count needed to retrigger inside free spins (default 3). T_MULT_LOW=0 restores the full 2x–50x wild multiplier table and T_MULT_ADD=0 switches multiplier stacking from additive back to multiplicative — both make the game dramatically hotter than target.
