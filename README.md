# SafeCircle — Women's Safety App

A modern, offline-first personal & women's safety platform built with **Kotlin + Jetpack Compose**, **Firebase**, and an installable **Progressive Web App (PWA)** companion.

- **Live Web App:** https://safecircle-safety-app.vercel.app
- **Platform:** Android (Kotlin, Jetpack Compose, Material 3) + Web PWA (`web/`)

## Features

### Emergency SOS & Safety Tools
- **Multi-Trigger SOS:** 3s cancelable SOS button, **Power button 5× press** (Android) / **5× Shift or Esc** (Web), **shake gesture**, and **home-screen widget**.
- **Offline SMS & Auto-Call:** Sends emergency SMS with a live Google Maps link and battery percentage even without mobile data/Wi-Fi, plus one-tap emergency calling (`112`, `1091`, `100`, `108`).
- **Foreground Live Tracking:** Battery-aware GPS location sharing that adapts intervals on low/critical battery.
- **Safe-Arrival Timer:** Check in with **"I'm Safe"** before the timer ends; otherwise contacts are alerted automatically.
- **Fake Call Mode:** Full-screen incoming call simulator with ringtone and delay presets to exit uncomfortable situations discreetly.
- **Audio & Video Evidence Vault:** Captures evidence locally on-device (`filesDir/evidence/` on Android, IndexedDB on Web) excluded from automatic cloud backups.
- **Nearby Police Stations & Hospitals:** Live map with category filters, calling, and one-tap navigation.

### Private Groups, Security & Backend
- **Private Circles:** 6-character ambiguity-free join codes (`ABCDEFGHJKMNPQRSTUVWXYZ23456789`).
- **Role-Based Access Control (RBAC):** `ADMIN` and `MEMBER` permissions enforced in both app domain logic and `firebase/firestore.rules`.
- **AES-256-GCM Encryption:** Hardware-backed `AndroidKeyStore` (Android) / Web Crypto API (Web) encrypting contacts and group-scoped location payloads.
- **Firebase Backend:** Auth, Cloud Firestore, TypeScript Cloud Functions (high-priority FCM alerts, overdue timer checks, audit logs), and Storage rules.

## Tech Stack

| Layer | Technologies |
|---|---|
| Android App | Kotlin 2.0, Jetpack Compose (Material 3), MVVM + Clean Architecture, Hilt, Coroutines/Flow, Room, DataStore, WorkManager, CameraX |
| Web App (PWA) | HTML5, CSS3, Vanilla JS, Web Crypto (AES-256-GCM), IndexedDB, Service Worker, Leaflet + Overpass API |
| Backend | Firebase Auth, Cloud Firestore, Cloud Functions (TypeScript), FCM, Firebase Storage |
| Quality & CI | JUnit 4, MockK, GitHub Actions CI |

## Project Structure

- `app/` — Native Android app (Kotlin, Compose, Services, Widget, Unit Tests)
- `firebase/` — Firestore & Storage security rules, indexes, TypeScript Cloud Functions
- `web/` — Installable SafeCircle PWA web app
- `.github/workflows/` — Android CI (`android-ci.yml`) & Pages deployment (`deploy-pages.yml`)
- `SECURITY.md` — Threat model, encryption & RBAC architecture

## Quick Start

- **Web App:** Open `https://safecircle-safety-app.vercel.app` or serve `web/` locally.
- **Android App:** Open this folder in **Android Studio Ladybug (2024.2+)** and run immediately in Offline Demo Mode (pre-seeded circle code: `SF7K9M`), or add `app/google-services.json` and `MAPS_API_KEY` in `local.properties` for live Firebase & Maps.
