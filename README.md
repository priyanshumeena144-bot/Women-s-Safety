# SafeCircle — Modern Women Safety Android App

A production-grade, offline-first Women Safety Android application rebuilt with **Kotlin, Jetpack Compose (Material 3), MVVM + Clean Architecture, Hilt, Coroutines/Flow, Room, WorkManager, AndroidKeyStore AES-256-GCM Encryption, and Firebase (Auth, Firestore, Cloud Functions, FCM)**.

> Built as a modern upgrade over the original 2022 Java/XML/Firebase Realtime Database app — adding real emergency triggers, offline SMS fallback, encrypted group-scoped location sharing, server-side RBAC, automated testing, and CI.

---

## Key Features

### Emergency Safety Triggers & Protection
- **Multi-Trigger SOS**: In-app SOS button (3s cancelable countdown), **Power Button 5x press**, **Shake gesture** (debounced accelerometer), and **Home Screen 1-Tap SOS Widget**.
- **Offline Live Location SMS + Auto-Call**: Sends cellular SMS (`SmsManager`) containing a clickable Google Maps URL and battery level **even without mobile data/Wi-Fi**, then places an emergency call to the primary contact.
- **Foreground Live Tracking Service**: Uses `FusedLocationProviderClient` inside an Android 14+ typed foreground service (`location`) so tracking keeps working when the app is closed.
- **Battery-Aware Adaptive Tracking**: Dynamically slows polling frequency on low/critical battery (3s SOS high-accuracy -> 15s SOS battery saver -> 60s/120s low battery) and tags low-battery warnings in alerts.
- **Safe-Arrival Timer**: Set a destination + duration (10–60 min). Tap **"I'm Safe"** on time to cancel; if missed, WorkManager (on-device) **and** a scheduled Cloud Function (server-side fallback) auto-alert your contacts.
- **Fake Call Mode**: Full-screen realistic incoming voice call UI with ringtone, timer, mute/speaker controls, and quick dismiss.
- **Evidence Vault**: Auto-records ambient audio via `MediaRecorder` on SOS trigger (CameraX video ready) into app-private storage excluded from cloud backups.
- **Nearby Police Stations & Hospitals Map**: Embedded Google Maps Compose view with category filters and 1-tap navigation/calling (plus graceful fallback when `MAPS_API_KEY` is unset).

### Private Groups, Security & Backend
- **Unique 6-Char Join Codes**: Cryptographically random, unambiguous alphabet (excludes `0, O, 1, I, L`).
- **Role-Based Access Control (RBAC)**: `ADMIN` / `MEMBER` roles enforced in both domain use cases and Firestore Security Rules.
- **AES-256-GCM Encryption**: Hardware-backed `AndroidKeyStore` encrypts local contacts and wraps group-scoped symmetric keys; live locations stored inside `groups/{groupId}/locations/{uid}` are strictly encrypted and visible only inside that group.
- **Firebase Cloud Functions (TypeScript)**: High-priority FCM SOS fanout, overdue Safe-Arrival timer escalation, group-join notifications, stale token cleanup, and immutable security audit logs.
- **Offline-First Sync**: Room persists contacts, groups, queued GPS points, and SOS events; `OfflineSyncWorker` automatically flushes when connectivity returns.

---

## Architecture Diagram

```mermaid
flowchart TD
    subgraph UI["Presentation Layer (Jetpack Compose + Material 3)"]
        Home["Home / SOS Screen"]
        Groups["Private Circles & RBAC"]
        Map["Nearby Help Map"]
        Timer["Safe-Arrival Timer"]
        Fake["Fake Call & Evidence Vault"]
        Settings["Settings & Contacts"]
    end

    subgraph Domain["Domain Layer (Pure Kotlin)"]
        UC1["TriggerSosUseCase"]
        UC2["ManageGroupUseCase"]
        UC3["SafeArrivalTimerUseCase"]
    end

    subgraph Services["Android Safety Services & Triggers"]
        PB["PowerButtonReceiver (5x)"]
        SH["ShakeDetector (3 spikes)"]
        WG["SosAppWidgetProvider"]
        LS["LocationTrackingService (Foreground)"]
        SS["SosEmergencyService (Foreground)"]
        WM["WorkManager (Timer + OfflineSync)"]
        SMS["SmsEmergencySender (Offline Cellular)"]
        REC["EvidenceRecorderManager"]
    end

    subgraph Data["Data Layer (Offline-First)"]
        Room["Room DB + Retry Queues"]
        DS["DataStore Preferences"]
        Crypto["CryptoManager (AES-256-GCM / KeyStore)"]
    end

    subgraph Firebase["Firebase Backend"]
        Auth["Firebase Auth"]
        FS["Cloud Firestore + RBAC Rules"]
        CF["Cloud Functions (TypeScript)"]
        FCM["FCM Push Notifications"]
    end

    UI --> Domain
    PB --> SS
    SH --> SS
    WG --> SS
    SS --> UC1
    WM --> UC3
    UC1 --> SMS
    UC1 --> REC
    UC1 --> Room
    UC2 --> Room
    LS --> Crypto --> Room
    Room --> FS
    FS --> CF --> FCM
    Auth --> FS
```

### SOS Execution Sequence

```mermaid
sequenceDiagram
    participant User
    participant Trigger as Trigger (Button/5x Power/Shake/Widget)
    participant Service as SosEmergencyService
    participant UseCase as TriggerSosUseCase
    participant SMS as SmsManager (Offline)
    participant Local as Room + Evidence
    participant Cloud as Firestore + Cloud Functions + FCM

    User->>Trigger: Activate SOS
    Trigger->>Service: Start Foreground Service
    Service->>UseCase: Invoke SOS workflow
    UseCase->>Local: Start Audio Evidence Recording
    UseCase->>SMS: Send Maps link + Battery % SMS
    UseCase->>Local: Persist SOS Event (Offline Safe)
    UseCase->>User: Auto-call primary contact
    Local-->>Cloud: Sync when online (or immediately)
    Cloud-->>Cloud: Verify rules & log audit event
    Cloud->>User: Fan out high-priority FCM to Circle members
```

---

## Tech Stack

| Layer | Technology |
|---|---|
| Language | Kotlin 2.0.21 |
| UI | Jetpack Compose (Material 3), Navigation Compose |
| Architecture | MVVM + Clean Architecture |
| DI | Hilt 2.52 (with `HiltWorkerFactory`) |
| Async | Coroutines & StateFlow / Flow |
| Local Storage | Room 2.6.1, DataStore Preferences |
| Background Work | Foreground Services (`location`, `microphone`), WorkManager 2.10 |
| Security | `AndroidKeyStore`, AES-256-GCM (`CryptoManager`), Firestore RBAC Rules |
| Backend | Firebase Auth, Firestore, Cloud Functions (Node 20 / TS), FCM, Storage |
| Maps & Location | `FusedLocationProviderClient`, Google Maps Compose, Places API |
| Testing & CI | JUnit 4, MockK, Coroutines Test, GitHub Actions CI |

---

## Setup & Running Locally

### 1. Open in Android Studio
1. Open `c:\Users\ASUS\OneDrive\Desktop\Womens safety` in **Android Studio Ladybug (2024.2+)**.
2. Copy `local.properties.example` to `local.properties` and set your `sdk.dir` (Android Studio handles this automatically) and optional `MAPS_API_KEY`.
3. Sync Gradle and run the app!
   - **Out-of-the-box Demo Mode**: Even without Firebase or Maps keys, the app compiles and launches cleanly into **Offline Demo Mode** with a pre-seeded `Family Circle` (join code `SF7K9M`) and sample nearby police/hospitals.

### 2. Enable Live Firebase Backend (Optional)
1. Create a project in [Firebase Console](https://console.firebase.google.com/).
2. Enable **Authentication (Email/Password)**, **Cloud Firestore**, **Cloud Storage**, and **Cloud Messaging**.
3. Register Android package `com.safecircle.app` (and `com.safecircle.app.debug` for debug builds).
4. Copy `app/google-services.json.template` or download your real `google-services.json` into `app/google-services.json`.
5. Deploy rules and Cloud Functions:
   ```bash
   cd firebase
   firebase deploy --only firestore:rules,firestore:indexes,storage,functions
   ```

### 3. Run Unit Tests & Build
```bash
# In Android Studio or terminal with Gradle 8.9 + JDK 17 + Android SDK
gradle testDebugUnitTest
gradle assembleDebug

# Build & typecheck Firebase Cloud Functions
cd firebase/functions && npm install && npm run build
```

---

## Project Structure

```
.github/workflows/android-ci.yml   # Automated unit tests, debug APK & Functions CI
app/src/main/java/com/safecircle/app/
├── core/                          # Crypto, GeoUtils, BatteryPolicy, JoinCode, Network, Permissions
├── data/                          # Room DB/DAOs, DataStore, Firebase & Places datasources, Repos
├── di/                            # Hilt modules
├── domain/                        # Pure Kotlin models, repository interfaces & use cases
├── service/                       # Foreground services, Power/Shake detectors, SMS, Evidence, Workers, FCM
├── widget/                        # Home screen 1-tap SOS widget
└── ui/                            # Material 3 Compose screens (Auth, Home, Groups, Map, Timer, FakeCall, Evidence, Settings)
app/src/test/                      # Unit tests (Crypto, PowerButton, Shake, BatteryPolicy, GeoUtils, JoinCode, UseCases)
firebase/                          # firestore.rules, storage.rules, indexes, TypeScript Cloud Functions
SECURITY.md                        # Threat model, encryption & RBAC documentation
```

---

## Resume-Ready Summary

- Architected **SafeCircle**, a modern offline-first Women Safety Android app in **Kotlin, Jetpack Compose, MVVM + Clean Architecture, Hilt, Room, and Firebase** (upgraded from a 2022 Java/XML prototype).
- Engineered **multi-trigger SOS** (5x power button, debounced shake, home widget) with **offline cellular SMS + Google Maps link**, auto-call, auto-recorded audio evidence, and a battery-aware foreground location service.
- Secured private groups with **6-character join codes, Admin/Member RBAC Firestore security rules, AES-256-GCM encryption via AndroidKeyStore**, and **TypeScript Cloud Functions** for high-priority FCM alert fanout and audit logging.
- Added automated **JUnit/MockK unit tests** and **GitHub Actions CI** verifying Android builds, unit tests, and Cloud Functions compilation on every push.
