# Mobile (M5)

Expo development build, TypeScript, Android only. The app scans the dashboard
QR, pairs at `POST /api/pair`, then keeps a foreground service alive for the
websocket, speech and GPS. Settings and UI text come from `/api/config` and
`/api/i18n/{lang}`; the only local secret is the public server URL.

## Setup

1. Copy `.env.example` to `.env` and set the HTTPS Tailscale Funnel URL:
   `EXPO_PUBLIC_PUBLIC_URL=https://your-server.example.ts.net`
2. Install and build the development client on a connected Android phone or
   emulator:
   `npm install`
   `npx expo run:android`
3. Start Metro afterwards with `npm start`. Open the installed AccessAI app,
   not Expo Go.

The server must be running and `EXPO_PUBLIC_PUBLIC_URL` must be reachable from
the phone. Location and notification permissions are requested when assistance
starts.

## Build an installable APK

Local build (requires JDK 17 or newer and the Android SDK with CMake + NDK):

```powershell
cd mobile
npm install
npx expo prebuild --platform android --clean
cd android
.\gradlew.bat :app:assembleRelease
```

The APK is `mobile/android/app/build/outputs/apk/release/app-release.apk`.
The release variant is signed with the debug keystore, which is fine for
sideloading onto a test phone. `EXPO_PUBLIC_PUBLIC_URL` is baked into the JS
bundle, so set `.env` before this build; changing it later means rebuilding.

On Windows the native build needs long-path support. The Android SDK's CMake
3.22.1 bundles Ninja 1.10.2, which rejects object paths longer than 260
characters (`Filename longer than 260 characters`, or `mkdir ... No such file
or directory`). Enable long paths once as Administrator, then replace that
Ninja with version 1.12 or newer; it is a one-time fix (reinstalling the SDK
CMake package restores the old binary):

```powershell
Set-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem' `
  -Name LongPathsEnabled -Value 1

$ninjaDir = "$env:LOCALAPPDATA\Android\Sdk\cmake\3.22.1\bin"
Copy-Item "$ninjaDir\ninja.exe" "$ninjaDir\ninja-1.10.2.exe"   # backup
# Download ninja-win.zip from https://github.com/ninja-build/ninja/releases
Copy-Item .\ninja.exe "$ninjaDir\ninja.exe" -Force
& "$ninjaDir\ninja.exe" --version   # must be 1.12 or newer
```

Do not build through a `subst` drive or a directory junction: Node resolves
them back to the real path and the mixed roots break codegen.

EAS build (no local Android SDK needed):

```powershell
cd mobile
npx eas-cli@latest login
npx eas-cli@latest env:create --name EXPO_PUBLIC_PUBLIC_URL --value https://your-server.example.ts.net --environment preview --visibility plaintext
npx eas-cli@latest build -p android --profile preview
```

EAS prints a download link for the APK when the build finishes.
