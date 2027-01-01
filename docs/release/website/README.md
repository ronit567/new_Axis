# Axis listing links

The app shares `https://dataaxis.org/listing/?id=<listing UUID>`. Signed-out visitors with the app can open the item as a guest. Axis still uses the usual listing permissions, and shows its unavailable screen if the item cannot be read. Visitors without the app see the fallback page with a link to the App Store.

Publish the association file and listing page from this directory at their matching paths in the website project. Merge the `_headers` rule into the site's Netlify headers. The association file must return a direct HTTPS 200 response with `application/json` and no redirect.

Verify the signed build has the `applinks:dataaxis.org` entitlement. Confirm the association file via `swcutil dl -d dataaxis.org`, then send a real listing link through Messages and test from a fresh install and while Axis is open. Check guest details, a deleted listing, and a guest who signs in after tapping Message. Verify the browser fallback on a device without Axis installed.
