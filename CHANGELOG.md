# Changelog

## 1.4.0

- Redesigned the popup and settings page with a new wordmark, updated icons, and a locally bundled Nunito font.
- The popup now remembers your XP target and bonus choice. Scheduled runs have separate preferences, and settings save automatically.
- Fixed the overlapping completion message and aligned the reload icon with its label. **Reload Duolingo** now works only on the active Duolingo tab and dismisses the result after a successful reload request.
- Removed the `tabs` and `activeTab` permissions. Updating clears the sign-in token cached by earlier versions.
- Raised the XP limit to 1,000 and changed the default delay to four seconds. The next scheduled time is an estimate.
- Changed how requests handle temporary failures and expired sign-ins. Fixed overlapping lesson timestamps.
- Added eight local regression tests and removed the automatic publishing workflow.

## 1.3.5

- Renamed the fork to autoduo and switched to an English-only interface.
- Removed the context menu, settings import and export, and unused artwork.

## 1.3.4 · 2026-12-08

- Changed how requests run on the Duolingo page and increased the timeout.
- Reported zero-XP results as warnings.

## 1.3.3 · 2026-08-22

- Added support for opening Duolingo in a background tab.
- Fixed the configured delay and handling of missing schedule preferences.
- Removed sensitive request and response data from logs.

## 1.3.0 · 2025-08-05

- Added scheduling, notifications, a settings page, a context menu, and settings import and export.
- Fixed progress display and saved preferences across browser sessions.

## 1.2.0 · 2025-08-02

- Added the reload button. Changed the default target from 20 to 10 XP and turned bonus XP off by default.

## 1.1.0 · 2025-07-30

- Added a popup footer with a GitHub link and adjusted the layout in both themes.

## 1.0.0 · 2025-07-25

- First release with XP targets, optional bonuses, saved progress, and light and dark themes.
