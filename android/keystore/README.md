# Sideload signing key

`mittimotion-sideload.keystore` signs every **debug / sideload** APK this project
produces — on a laptop and on CI alike.

It is committed on purpose. Android identifies an app by package name **and**
signing certificate, so two APKs of the same version signed by different keys
cannot replace each other: the phone answers `App not installed`
(`INSTALL_FAILED_UPDATE_INCOMPATIBLE`). The default debug keystore is per
machine (under `ANDROID_SDK_HOME`) and on a CI runner it is generated fresh for
every job, which is exactly how a sideloader ends up with an un-updatable app.

| Field | Value |
| --- | --- |
| File | `android/keystore/mittimotion-sideload.keystore` |
| Type | PKCS12 |
| Alias | `androiddebugkey` |
| Store / key password | `android` |
| SHA-256 | `FF:37:E1:9C:1B:48:0B:3C:B8:00:9C:F6:A6:A8:60:90:37:87:26:F3:00:44:CA:55:DC:CA:9F:1F:B4:39:23:FC` |
| Valid until | 2056 |

## What this key is not

It is not a distribution key. Anyone can read it, so a Play Store upload or any
build you hand to strangers must be signed by the private `release` key instead
(`android/keystore.properties`, see `android/app/build.gradle`), which stays
git-ignored.

Never regenerate or replace this file: every phone that already has MittiMotion
installed trusts this certificate, and a new key means "uninstall first" for all
of them.

Verify any APK built here with:

```powershell
& "$env:ANDROID_HOME\build-tools\36.0.0\apksigner.bat" verify --print-certs release\MittiMotion-0.3.1.apk
```

The `Signer #1 certificate SHA-256 digest` must match the table above.