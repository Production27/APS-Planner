# Going back to the old server (f3db2fa)

**Fix forward if at all possible.** Correct the fault and deploy again. The old server doesn't know some things the new
one stores, so going back can lose changes. Go back only if people can't work and a fix would take too long.

## Don't go back while

- **an account change is still waiting to be copied.** The old server only reads the copy, so someone removed or demoted
  could get back in.
- **a "delete all company data" request is scheduled or running.** Cancel a scheduled one first and wait for a running
  one to finish. The old server can delete after a cancellation, and forgets that it was closed.
- **a deletion was finished recently.** The old server lets a browser that was offline at the time put the old jobs back.

## Check and copy first

1. **Account changes.** As an admin, open Admin > Backups with the browser's developer tools on the Network tab, and
   look at the answer to `list-backups`. `accountsWaiting` must be `[]`. Names in it mean changes are waiting: they are
   sent again on their own, so look again after a few minutes. `null` means it couldn't be checked, so don't go back.
2. **Deletion.** In Cloudflare, under KV > USERS_KV, there must be no key `data-deletion-scheduled`.
3. **Project backups.** The old server keeps the 30 newest files in `backups/` (about a week) and deletes the rest at
   its next backup, within 6 hours. Copy the older ones you want from R2 > aps-planner-backups to a PC first. They
   can't be got back afterwards.
4. **Removed attachments.** They wait 60 days under `trash/attachments/` in the same bucket. The old server can't open
   them or put them back. Copy any you need. It doesn't delete them.

## Go back

From the `worker` folder:

```
npx wrangler deployments list        # find the version that ran before
npx wrangler rollback <version-id>
```

Leave the `aps-planner-accounts` bucket and everything in it alone. The new app works with the old server, so the app
itself can stay.

While the old server runs there are no account backups, and don't use "delete all company data".

## Forward again

`npx wrangler deploy` from the `worker` folder. Account changes made meanwhile on the old server are picked up. Then
press Backup Now and check that Accounts has a new file.
