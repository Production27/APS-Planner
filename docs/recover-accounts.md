# Getting the accounts back

TeamSync saves every account (with its password hash), the sign-in settings and each person's notification
settings every 6 hours to `backups-accounts/` in the R2 bucket `aps-planner-accounts`,
which holds nothing else.

**Someone was removed by mistake, and an admin can still sign in:** Admin > Backups, choose Accounts, press Restore and
type the names to bring back. Existing accounts are never changed.

**Nobody can sign in, because the accounts are gone:** run this on a PC with the TeamSync code, as the owner of the
Cloudflare account. There is deliberately no way to do this from the app or over the internet: it needs the Cloudflare
sign-in, which can already read and change everything here.

```
npx wrangler login
node worker/scripts/recover-accounts.mjs            # shows what is missing, writes nothing
node worker/scripts/recover-accounts.mjs --write    # puts it back
```

- `--only ann,bob` puts back only those accounts (one admin is enough: the rest can then be done from the app).
- `--key backups-accounts/accounts-<time>.json` uses an older copy. The names are in the Cloudflare dashboard under
  R2 > aps-planner-accounts > backups-accounts. The default is the newest good copy.
- It only adds what is missing. An account that exists is left exactly as it is.
- An email address another account has by now stays with that account; the script says who comes back without theirs.
- Everyone put back signs in again with the password they had. Calendar links and Claude connections are not in the
  backup (they are secrets of their own): people make those again in Settings.
- Two-step codes keep working only while the Worker secret `ROOM_TOKEN_SECRET` is the same one. If that was lost too,
  an admin resets two-step for each person; an admin who can't get in needs a recovery code.
- If the KV namespace itself was deleted: `npx wrangler kv namespace create USERS_KV`, put the new id in
  `worker/wrangler.jsonc`, deploy, then run the script.
