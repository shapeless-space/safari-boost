# Publish SiteTint on the Mac App Store

Copy all store text from [listing.json](./listing.json). `npm test` checks its length limits and that versions match.

## Before the first upload

The bundle ID `app.sitetint.SiteTint` cannot change after the first upload. To use another name or ID, change it first.

1. Push `PRIVACY.md` and `SUPPORT.md` to `main`. The store listing and the app link to them.
2. In Xcode, open **Settings → Accounts** and add your Apple Developer account.
3. Find your 10-character Team ID at [developer.apple.com/account](https://developer.apple.com/account) under **Membership details**.
4. In [App Store Connect](https://appstoreconnect.apple.com), open **Business** and accept any pending agreements.

## Test in Safari

1. Open `safari/SiteTint/SiteTint.xcodeproj` and select your team for both targets.
2. Press **⌘R**, then turn on SiteTint in **Safari → Settings → Extensions**.
3. On a few websites, check the on/off switch, a palette, the Tint Pad, custom CSS, and that settings survive a Safari restart.
4. Undo the team change before you release: `git checkout safari/SiteTint/SiteTint.xcodeproj`. The release command passes the team itself.

## Create the app record

1. Register both bundle IDs at [Identifiers](https://developer.apple.com/account/resources/identifiers/list): `app.sitetint.SiteTint` and `app.sitetint.SiteTint.Extension`. No extra capabilities are needed.
2. In App Store Connect, choose **Apps → + → New App**. Select **macOS**, the bundle ID `app.sitetint.SiteTint`, and any SKU, for example `sitetint-mac`.
3. Enter the fields from `listing.json`.
4. Upload the images in [screenshots](./screenshots/) in number order.
5. Under **App Privacy**, choose **Data Not Collected**.
6. Answer the age rating questions. SiteTint has no content of its own.
7. Set the price and countries. To sell in the EU, also complete the trader status question.

## Upload and submit

```bash
npm run release -- --team ABCDE12345 --upload
```

After Apple finishes processing, select the build on the version page, paste `reviewNotes` into **App Review Information**, and choose **Submit for Review**.

## Later versions

Change the version in `package.json`, `src/manifest.json`, and both `MARKETING_VERSION` entries in the Xcode project. `npm test` fails if they differ. Xcode sets the build number during upload.
