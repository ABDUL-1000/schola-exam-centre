# Signing the Windows installers

The Exam Centre and Exam Kiosk installers are not signed yet. Windows SmartScreen then shows
"Windows protected your PC". Schools can still install: click **More info → Run anyway**.
Signing puts "Schola" as the publisher and, over time, removes that warning.

## What to buy

Signing needs a **code-signing certificate** issued to the company (Schola's registered
business name, CAC documents). Since 2023 the private key must live on a hardware token or a
cloud signing service, so there is no plain `.pfx` file any more.

| Option | Roughly | Notes |
| --- | --- | --- |
| **OV certificate with cloud signing** (SSL.com eSigner, Certum SimplySign, Sectigo + cloud HSM) | $130–400 per year, plus cloud-signing fees for some | Works from any build PC. SmartScreen trust builds up as schools install. |
| **OV/EV certificate on a USB token** (Sectigo, DigiCert, GlobalSign) | $250–600 per year | Sign on the PC with the token plugged in. EV no longer skips SmartScreen's reputation check, so OV is enough. |
| **Azure Artifact Signing** (formerly Trusted Signing) | about $10 per month | Cheapest, but only for organisations in the countries Microsoft supports. Check whether a Nigerian company qualifies before you choose it. |

Validation takes 1–10 working days (company documents, a phone call).

## Once you have it

Install the vendor's tool (eSigner CKA, SimplySign Desktop or the token driver) so the
certificate shows in Windows' certificate store. Copy its **thumbprint** (SHA-1).

### Exam Centre (electron-builder)

In `package.json` → `build.win`, add:

```json
"signtoolOptions": {
  "certificateSha1": "<thumbprint>",
  "publisherName": "<company name exactly as on the certificate>",
  "timeStampServer": "http://timestamp.digicert.com",
  "rfc3161TimeStampServer": "http://timestamp.digicert.com"
}
```

For Azure Artifact Signing, use `"azureSignOptions"` instead (see electron-builder's docs) and
set `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET` in the build environment.

### Exam Kiosk (Tauri)

In `../schola-exam-kiosk/src-tauri/tauri.conf.json` → `bundle.windows`, add:

```json
"certificateThumbprint": "<thumbprint>",
"digestAlgorithm": "sha256",
"timestampUrl": "http://timestamp.digicert.com"
```

For a cloud signing tool that isn't in the certificate store, use
`"signCommand": "<tool> sign ... %1"` instead (`%1` is the file to sign).

Then build as usual (`npm run dist`, `npm run build`). Check a file with
`signtool verify /pa /v "<installer>.exe"`.

Never commit the certificate, its password or cloud-signing credentials; keep them in the
build PC's certificate store or environment variables.
