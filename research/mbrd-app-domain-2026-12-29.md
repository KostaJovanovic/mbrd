# mbrd.app: moving day

mbrd.app is the main address since 2026-12-29. It was registered that day in another
Cloudflare account and moves to the one that has the `mbrd` Worker. Cloudflare allows that
once the domain is more than 10 days old, so not before **2027-01-08, 22:15 UTC**. Until
then a custom hostname on valjdakosta.com sends mbrd.app to the same Worker, so one push
updates both addresses.

Status: the app names mbrd.app. The board move is built and switched off. The custom
hostname is waiting for the feature to be turned on.

## Before

- Google Cloud console, the *Web application* client: add `https://mbrd.app` to the
  authorised origins and `https://mbrd.app/oauth.html` to the redirect URIs, and keep the
  old ones. Without them Google Drive does not sign in at mbrd.app.
- Leave DNSSEC off for mbrd.app. The move is refused while it is on.

## On the day

Nothing set up for the domain comes with it, so mbrd.app can be down between 3 and 4. The
old address keeps working.

1. New account: add mbrd.app as a site, on the Free plan.
2. Old account: Manage Domain > Configuration > Start.
3. New account: Manage Domains > View Actions > accept, within five days.
4. New account: delete the custom hostname and the route for mbrd.app on valjdakosta.com, then
   add mbrd.app to the `mbrd` Worker as a custom domain.
5. Open https://mbrd.app, a share link and a Google Drive sign-in.

## After

Set `MOVING` to `true` in `web/assets/js/storage/cloud/config.ts` and push. The old address
then asks people with boards to bring them over and sends everybody else straight on
(`ui/moving.ts`; `npm run test:browser -- moving.spec.js` tests it). Do not take the old
address down: boards that were never brought over exist only there, and
`https://mbrd.valjdakosta.com/#stay` opens them. Earlier versions of a board do not come over.

After the move the domain cannot change registrar for 30 days.
