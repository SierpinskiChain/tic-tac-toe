# HOWTO — build, deploy and customise this app

Everything below uses one wallet: your **Fractal wallet**
(`npx @sierpinskichain/fractal login` writes the mnemonic to `~/.fractal/wallet`).
On the Sierpinski testnet, any valid v3 `.sp` address can deploy a site and a
contract — there is no role to request.

## Prerequisites

- [Bun](https://bun.sh) 1.3+
- [Zig](https://ziglang.org) 0.17.x (to build the contract)
- Your Fractal wallet:

  ```bash
  npx -y @sierpinskichain/fractal login     # prints your .sp address
  npx -y @sierpinskichain/fractal wallet balance
  ```

  You need a little **SPC**: publishing a site costs **5 SPC / month** (the fee
  goes to the site treasury), and a contract deploy costs the normal network
  fee (free on testnet). Get testnet SPC from the faucet or another wallet.
  The wallet can be passed via `FRACTAL_MNEMONIC` instead of the file.

## 1. Build the contract

```bash
bash contracts/build.sh        # → contracts/artifacts/tic-tac-toe.wasm
```

The contract is plain Zig with the Sierpinski host ABI (no framework): it reads
its args string from memory at offset 64, writes its result at 256, and uses
`host_read`/`host_write` for KV storage. See the header of
`contracts/tic-tac-toe.zig` for the exports (`record`, `total`, `wins`, `get`).

## 2. Deploy the contract

```bash
bun scripts/deploy-contract.ts
```

This:

1. derives the contract address from **your** Ed25519 key and the name
   `tic-tac-toe` (`contractAddressV3(1, edPub, "tic-tac-toe")`);
2. signs `deployContract` with your wallet (hybrid v3 caller envelope);
3. sends it to the public Fractal RPC proxy (`https://fractal.sierpinskichain.com/api/rpc`)
   — override with `FRACTAL_RPC` (a node URL) and `FRACTAL_RPC_TOKEN` if needed;
4. writes the address into `src/lib/contract-address.ts`.

Redeploying the same name from the same wallet overwrites the bytecode at the
same address and keeps existing storage. To use another contract name, change
`CONTRACT_NAME` in `scripts/deploy-contract.ts` (and `TICTACTOE_CONTRACT`
imports keep working — the address is regenerated).

> The node verifies the caller signature over the generic caller preimage
> (`spc-caller-auth-v3`), and any signed v3 address may deploy. A legacy
> (v1/v2) caller would need the `DEPLOY_CONTRACT` role instead.

## 3. Build and deploy the site

```bash
bun run build:contract         # if you changed the contract
bun run deploy                 # build (static export) + fractal deploy out --name tic-tac-toe
```

`bun run deploy` runs:

```bash
rm -rf out && next build && npx @sierpinskichain/fractal deploy out --name tic-tac-toe --no-build
```

The site is live at `https://tic-tac-toe.spcapp.net` (first publish costs
5 SPC for the first month; `fractal site renew tic-tac-toe` extends it).

### Changing the site name

`--name tic-tac-toe` is the Fractal site name → `tic-tac-toe.spcapp.net`.
Use `--name <your-app>` for your own site (the first publish for a new name
charges the 5 SPC site fee). Update the footer in `src/app/page.tsx` and the
comment in `src/lib/chain.ts` if you want to show your own host name.

## 4. Try it

- Open the site, play a win: the result box says **"Winner logged on chain as
  game #N"** and the winners table shows the new row (it reads `total` +
  `w:<i>` from the contract).
- Click **Sign in with TriWallet** to sign in with a Sierpinski wallet: the
  win is then signed by your wallet (`spc_signMessage`) and the contract records
  your address as the recorder. Without signing in, a browser-local guest
  wallet signs the call so the app works with no wallet.
- The contract chip in the header links to the contract on the explorer.

## How the signed call is built

```
message = spc-contract-call-v1|<chain_id>|<contract>|<method>|<args>|<ts>|<nonce>
```

- `args` for `record`: `game_id|winner|loser|mark|board|ts`
  (`board` is 9 chars of `X`, `O`, `-`; `mark` is the winner's mark).
- TriWallet returns `{ signature, pubkey, pq: { alg, pqPubkey, pqSignature } }`
  for v3 accounts. A v3 address commits to the hybrid key, so both halves are
  sent: `caller_pubkey = ed25519_pk ‖ ml_dsa_pk`,
  `caller_signature = ed25519_sig ‖ ml_dsa_sig`, `caller_alg: 4`,
  `caller_sig_version: 3`.
- The node checks the address binding, the 5-minute timestamp window, the
  signature, and a strictly increasing nonce per address.

A minimal TypeScript caller (e.g. for a script) signs the same message with
`signContractCallPq` from `@sierpinskichain/sdk`:

```ts
import { HdWallet, signContractCallPq } from "@sierpinskichain/sdk";

const wallet = HdWallet.fromMnemonic(mnemonic.split(" "), 3);
const address = wallet.address(0);
const args = `game1|Ada|Grace|X|XXXOO----|${Date.now()}`;
const nonce = Date.now() * 1000;
const auth = signContractCallPq(wallet.deriveAccount(0), CONTRACT, "record", args, nonce, {
  chainId: BigInt(2),
});
await fetch("https://fractal.sierpinskichain.com/api/rpc", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "callContract",
    params: { contract_address: CONTRACT, method: "record", args,
      caller: address, caller_principal: address, ...auth },
  }),
});
```

## Customising

- **Game rules / board UI** — `src/lib/game.ts` and `src/components/board.tsx`.
- **What is logged** — `record()` in `contracts/tic-tac-toe.zig`; the args format
  is shared between the contract and `recordWin()` in `src/lib/chain.ts`.
- **Contract reads** — `fetchWinners()` in `src/lib/chain.ts` reads `total` and
  `w:<i>` through `ContractClient.queryKey`.
- **Styling** — shadcn/ui (base-nova) + Tailwind v4; tokens in
  `src/app/globals.css`. Add components with `npx shadcn add <name>`.
- **Explorer links** — `explorerContractUrl` / `explorerAddressUrl` in
  `src/lib/chain.ts`.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `deployContract: Permission denied` | You signed with a legacy v1/v2 address. Deploy from a v3 (hybrid) Fractal wallet. |
| `Invalid caller signature` | The wallet's account is not a v3 hybrid account, or the timestamp is >5 min off. |
| `Caller nonce already used` | `caller_nonce` must strictly increase per address; the app uses `Date.now() * 1000`. |
| `args too large (max 256 bytes)` | Keep `record` args short (player names ≤ 60 chars). |
| `sitePublish: insufficient balance for site fee` | Top up the wallet: publishing costs 5 SPC per month. |
| `Not logged: insufficient balance or allowance` | A contract return code mapped to a generic message — usually `3` (bad args, e.g. a name with `|`). |
| 404 on the site after deploying | The edge caches the host → site record for ~10 s; wait a moment and reload. |

## Reference

- Fractal docs — `docs/fractal.md`, `docs/site-hosting.md` in the Sierpinski repo
- SDK — `@sierpinskichain/sdk` (`wallet`, `contract`, `triwallet` entry points)
- Explorer — <https://explorer.sierpinskichain.com>
