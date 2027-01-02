# mbrd.app: moving day

mbrd.app is the main address since 2026-12-29. It was registered that day in another
Cloudflare account and moves to the one that has the `mbrd` Worker. Cloudflare allows that
once the domain is more than 10 days old, so not before **2027-01-08, 22:15 UTC**. Until
then the old account has a second `mbrd` Worker, a copy of the site, with mbrd.app attached.
A DNS record alone cannot do it: pointed at a site in another account it answers error 1014.

Status: both Workers are linked to this repository, so one push updates both addresses. The
board move is on since 2026-12-30, before the domain changes accounts, by the maintainer's
decision: the old address asks people with boards to bring them over and sends everybody
else straight on (`MOVING` in `web/assets/js/storage/cloud/config.ts`, `ui/moving.ts`;
`npm run test:browser -- moving.spec.js` tests it). For somebody who
goes straight to mbrd.app, its board list has Find old boards, which asks the old address
for what this browser keeps there; the card goes once it has been used. Take it out of
`ui/library.ts` when most people have moved.

## Before

- Leave DNSSEC off for mbrd.app. The move is refused while it is on.

## On the day

Nothing set up for the domain comes with it, so mbrd.app can be down between 3 and 4, and the
old address sends people to it. Browsers that have opened mbrd.app before keep the app and
start it without the network; anybody new waits.

1. New account: add mbrd.app as a site, on the Free plan.
2. Old account: Manage Domain > Configuration > Start.
3. New account: Manage Domains > View Actions > accept, within five days.
4. New account: add mbrd.app to the `mbrd` Worker as a custom domain. Boards made at mbrd.app
   stay in people's browsers, since the address is the same.
   Turn on Web Analytics for mbrd.app there, or its visitors stop being counted.
   In `introducer/`, `wrangler deploy` from the new account puts `meet.mbrd.app` back:
   until then nobody can host or join.
5. Open https://mbrd.app, a share link and a Google Drive sign-in.
6. Old account: delete the `mbrd` Worker, and `mbrd-introducer`.

## After

Do not take the old address down: boards that were never brought over exist only there, and
`https://mbrd.valjdakosta.com/#stay` opens them. Earlier versions of a board do not come over.

After the move the domain cannot change registrar for 30 days.
