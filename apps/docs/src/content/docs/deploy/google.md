---
title: Connect Google
description: Register a Google app once so shops can connect their Google Sheets.
sidebar:
  order: 7
---

Shops connect a Google Sheet with **Connect with Google** (Settings → Connectors → Google Sheets). Products sync in every 15 minutes, confirmed orders take stock off the sheet, and each order gets a row in an "Orders" tab.

For the button to work, the install needs a Google app: a free registration that tells Google who is asking. You do this once; every shop then signs in with its own Google account. It takes about 10 minutes.

The app asks only for `drive.file`, Google's recommended permission: it can open the sheets a shop picks in Google's picker, nothing else in their Drive.

## 1. Create the project

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project (any name, e.g. "Shop inbox").
2. In **APIs & Services → Library**, enable **Google Sheets API** and **Google Picker API**.

## 2. Set up the sign-in screen

1. Open **Google Auth Platform** (APIs & Services → OAuth consent screen).
2. Choose **External**, and enter the app name shop owners will see and a support email.
3. Under **Data access**, add the scope `.../auth/drive.file`.
4. Under **Audience**, press **Publish app**. While the app is in "Testing", only test users you list can connect, and Google signs them out after 7 days.

Because `drive.file` is a non-sensitive scope, Google only asks for basic details (a privacy policy link and your domain) if it asks for review at all.

## 3. Create the credentials

1. In **Clients** (or **Credentials → Create credentials → OAuth client ID**), choose **Web application**.
2. Add your address under **Authorized JavaScript origins**: your `PUBLIC_URL`, e.g. `https://inbox.example.com`.
3. Add the redirect under **Authorized redirect URIs**: `https://inbox.example.com/api/catalog-source/google/callback`.
4. Copy the **Client ID** and **Client secret**.
5. In **Credentials → Create credentials → API key**, create a key. Restrict it to the **Google Picker API** and to your address (`https://inbox.example.com/*`).

## 4. Add them to `.env`

```
GOOGLE_CLIENT_ID=1234567890-abc123.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
GOOGLE_API_KEY=AIza...
```

Restart the server and worker. The **Connect with Google** button appears on Settings → Connectors → Google Sheets.

Each shop's access is kept encrypted in its own settings. Disconnecting removes it from Google too.
