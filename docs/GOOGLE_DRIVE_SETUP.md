# Google Drive setup

Snugg talks to Google directly from your computer, so each build needs an OAuth
client that identifies the app. Official releases can include one. If yours
doesn't, or you'd rather use your own, this takes about ten minutes.

## Create a client

1. In the [Google Cloud console](https://console.cloud.google.com), create a
   project.
2. Under **APIs & Services**, enable the **Google Drive API**.
3. Set up the consent screen. Choose **External** unless everyone using it is in
   your Google Workspace. Add the one scope Snugg uses:
   `https://www.googleapis.com/auth/drive.file`
4. While the app is in testing, add your own address as a test user.
5. Create an OAuth client ID of type **Desktop app**. No redirect address is
   needed: Snugg listens on `127.0.0.1` on a random port during sign-in.

## Give it to Snugg

In the app, press **Google Drive** at the top of the sidebar, then **Use my own
Google client**, and paste the client ID, plus the secret if Google issued one.

Or bake it into a build:

```sh
SNUGG_GOOGLE_CLIENT_ID=… SNUGG_GOOGLE_CLIENT_SECRET=… pnpm tauri build
```

A desktop client's secret can be extracted from any copy of the app. It isn't
confidential, and Snugg doesn't rely on it being so. PKCE is what protects the
sign-in.

## Use the same client everywhere

`drive.file` only lets an app see files it created, and Google decides which app
that was by its Cloud project. **Every computer that opens the same vault must
use a client from the same project.** With a client from another project, Snugg
will report that there are no vaults, even though they're still in your Drive.

Snugg never asks for wider access to work around this.

## Publishing a build for other people

- In testing mode only listed test users can sign in, and Google expires their
  refresh tokens after seven days. Move the consent screen to production before
  sharing a build.
- Google classes `drive.file` as non-sensitive, so it doesn't need the security
  assessment that wider Drive scopes do. Showing your app's name and logo on the
  consent screen needs brand verification: a homepage, a privacy policy and a
  verified domain.
- Google changes these rules. Check
  [its scope guide](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
  and the console before a release.

## In your Drive

Snugg makes a folder called `Snugg`. You can move or rename it. Don't change
what's inside: deleting files there can remove data that isn't on any of your
computers.

Disconnecting an account in Snugg revokes its access and leaves the files.
