# 🌸 Bloom

A minimal, self-hosted health and reminder planner built with Cloudflare Workers, designed for simplicity, privacy and everyday use.

Bloom works as a Progressive Web App (PWA), allowing you to install it directly onto your iPhone without downloading anything from the App Store.

![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
![Cloudflare](https://img.shields.io/badge/Cloudflare-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-5A0FC8?style=for-the-badge&logo=pwa&logoColor=white)

## Features

- 📅 Interactive weekly and daily calendar
- 🔔 Background push notifications
- 🔄 Daily and weekly recurring reminders
- ✅ Reminder completion tracking
- 🌍 Custom time zone support
- 📱 Installable as a standalone web application
- 📴 Offline access to previously saved reminders
- 📤 Apple Calendar and ICS export
- 🔒 Self-hosted infrastructure
- 🎨 Responsive interface
- 📦 Single-file deployment with no npm dependencies

## Table of Contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Installing on iPhone](#installing-on-iphone)
- [Enabling Notifications](#enabling-notifications)
- [Using Bloom](#using-bloom)
- [Troubleshooting](#troubleshooting)
- [Updating Bloom](#updating-bloom)
- [Privacy](#privacy)
- [Project Structure](#project-structure)

---

## Requirements

Before installing Bloom, you will need:

- A [Cloudflare account](https://dash.cloudflare.com/sign-up)
- A modern web browser
- An internet connection for push notifications
- iOS 16.4 or newer for iPhone push notifications

Bloom is designed for personal use and can be deployed using Cloudflare's free tier, subject to its usage limits.

You do not need:

- A custom domain
- A dedicated server
- An Apple Developer account
- Node.js
- Docker
- A permanently running computer

---

# Installation

Estimated setup time: 10–20 minutes, excluding possible Cloudflare configuration propagation delays.

All installation steps can be completed through your browser.

## Step 1 — Download the source code

1. Open the [Bloom repository](https://github.com/matvejsokels/Bloom).
2. Open the `worker.js` file.
3. Click the **Copy raw file** button.

Alternatively, open the raw source code directly:

[View worker.js](https://raw.githubusercontent.com/matvejsokels/Bloom/main/worker.js)

Copy the entire contents of the file.

## Step 2 — Create a Cloudflare account

1. Go to the [Cloudflare Dashboard](https://dash.cloudflare.com/).
2. Create an account or sign in.
3. Verify your email address if requested.
4. Open your Cloudflare account dashboard.

You do not need to register or purchase a domain.

## Step 3 — Create a Cloudflare Worker

1. Navigate to **Workers & Pages**.
2. Click **Create application**.
3. Select **Start with Hello World** if available.
4. Enter a name for your Worker.

Example:

```text
bloom-reminders
```

5. Click **Deploy**.
6. Open your newly created Worker.
7. Click **Edit code**.
8. Select all existing code using `Ctrl + A` or `Cmd + A`.
9. Delete the existing code.
10. Paste the entire contents of `worker.js`.
11. Click **Deploy** again.

Cloudflare will provide you with a public URL similar to:

```text
https://bloom-reminders.your-subdomain.workers.dev
```

Save this URL. You will need it later.

> At this stage, the interface should load, but notifications still require additional configuration.

---

## Step 4 — Create a D1 database

Bloom uses Cloudflare D1 to store notification schedules, push subscriptions and server-generated notification keys.

1. Return to the Cloudflare Dashboard.
2. Navigate to **Storage & Databases**.
3. Select **D1 SQL Database**.
4. Click **Create database**.
5. Enter the following database name:

```text
bloom-db
```

6. Keep the default location settings or select a suitable location.
7. Click **Create**.

You do not need to create SQL tables manually.

Bloom automatically initializes its database tables.

---

## Step 5 — Connect the database to your Worker

1. Navigate to **Workers & Pages**.
2. Select your Bloom Worker.
3. Open the **Bindings** tab.
4. Click **Add binding**.
5. Select **D1 database**.
6. Enter the following values:

| Setting | Value |
|---|---|
| Binding type | D1 database |
| Variable name | `DB` |
| Database | `bloom-db` |

7. Click **Add binding**.
8. Save or deploy the changes if prompted.

> [!IMPORTANT]
> The variable name must be exactly `DB`, including capitalization.
> The database itself can have a different name.

---

## Step 6 — Create an access code

Bloom uses an access code to restrict access to its notification API.

You create this password yourself.

1. Open your Bloom Worker.
2. Navigate to **Settings**.
3. Find **Variables and Secrets**.
4. Click **Add**.
5. Select **Secret** as the variable type.
6. Configure the following:

| Setting | Value |
|---|---|
| Type | Secret |
| Variable name | `ACCESS_CODE` |
| Value | Your own secure random password |

The password must contain at least 16 characters.

A random password of 32 or more characters is recommended.

### Generating a secure password

On Linux or macOS:

```bash
openssl rand -hex 24
```

Alternatively, use your password manager's password generator.

7. Save the generated password somewhere secure.
8. Enter it into the Cloudflare secret value field.
9. Click **Deploy** or **Save and deploy**.

> [!WARNING]
> Never publish your access code in your GitHub repository.
> Never hardcode it into worker.js.
> Anyone with this code can access the notification API.

You will need this password when enabling notifications.

---

## Step 7 — Configure the Cron Trigger

The Cron Trigger allows Cloudflare to check for upcoming reminders every minute, even when Bloom is closed.

1. Open your Bloom Worker.
2. Navigate to **Settings**.
3. Find **Triggers**, **Trigger Events** or **Cron Triggers**.
4. Click **Add**.
5. Select **Cron Trigger**.
6. Choose the Cron expression option.
7. Enter the following expression exactly:

```cron
* * * * *
```

8. Click **Save**.

### What does this expression mean?

| Field | Value |
|---|---|
| Minute | Every minute |
| Hour | Every hour |
| Day of month | Every day |
| Month | Every month |
| Day of week | Every weekday and weekend |

Cloudflare will now attempt to execute the reminder scheduler once every minute.

> [!NOTE]
> New Cron Triggers can take up to 15 minutes to become active.

---

## Step 8 — Verify your configuration

Before continuing, make sure your Worker has the following configuration:

| Configuration | Required value |
|---|---|
| Worker code | Contents of `worker.js` |
| D1 binding | `DB` |
| D1 database | `bloom-db` or your chosen name |
| Secret | `ACCESS_CODE` |
| Minimum password length | 16 characters |
| Cron Trigger | `* * * * *` |
| HTTPS | Enabled |

Your Cloudflare configuration is now complete.

---

# Installing on iPhone

Bloom can be installed directly onto your iPhone's Home Screen.

## Step 1 — Open Bloom

1. Open **Safari**.
2. Navigate to your Cloudflare Worker URL.

Example:

```text
https://bloom-reminders.your-subdomain.workers.dev
```

## Step 2 — Add Bloom to your Home Screen

1. Tap the **Share** button in Safari.
2. Scroll down.
3. Select **Add to Home Screen**.
4. Enable **Open as Web App** if the option appears.
5. Set the application name to `Bloom`.
6. Tap **Add**.

## Step 3 — Launch Bloom

Close Safari and open Bloom using its new Home Screen icon.

Bloom should now open as a standalone application.

> [!IMPORTANT]
> Install Bloom before creating your reminders.
> The Home Screen application and Safari may use separate local storage.

---

# Enabling Notifications

Once Bloom is installed:

1. Open Bloom from your Home Screen.
2. Tap **Settings**.
3. Select your preferred time zone.
4. Enter the `ACCESS_CODE` password you created earlier.
5. Tap **Enable alerts**.
6. Tap **Confirm alerts** if prompted.
7. Allow notifications when iOS asks for permission.
8. Tap **Send test alert**.

You should receive a notification saying:

> **Bloom**
>
> Your test notification is working.

The application should eventually display:

```text
Scheduler active
```

If it displays `Waiting for scheduler`, wait for the Cron Trigger to activate and tap **Refresh alerts**.

## Testing scheduled notifications

A successful test notification confirms that the push service accepted the request. You should also test the scheduler separately.

1. Create a reminder for five minutes in the future.
2. Save the reminder.
3. Confirm that the scheduler is active.
4. Close Bloom.
5. Lock your phone.
6. Wait for the reminder.

If the notification arrives, both the scheduler and push delivery are working for that test.

---

# Using Bloom

## Creating a reminder

1. Select a date.
2. Press **+ Add**.
3. Enter a reminder name.
4. Choose a category.
5. Select the date and time.
6. Choose a repeat frequency.
7. Press **Save reminder**.

## Available categories

- Vitamin
- Medicine
- Appointment
- Other

## Repeat options

| Option | Behaviour |
|---|---|
| Once | Occurs only on the selected date |
| Daily | Repeats every day |
| Weekly | Repeats on the same weekday every week |

## Completing a reminder

Tap the circular checkbox next to a reminder.

Completed occurrences are excluded from future notification checks for that date once synchronized.

## Editing a reminder

Tap the reminder name and modify its details.

Editing a recurring reminder affects the entire series. Changing its schedule resets its completion history.

## Deleting a reminder

1. Tap the reminder.
2. Select **Delete reminder**.
3. Confirm deletion.

## Changing your time zone

1. Open **Settings**.
2. Select **Time zone**.
3. Choose your preferred location.

Example time zones:

- `Europe/Copenhagen`
- `Europe/Riga`
- `Europe/London`
- `America/New_York`
- `Asia/Tokyo`

Changing the time zone preserves the selected clock times.

## Exporting to Calendar

1. Open **Settings**.
2. Scroll to **Calendar backup**.
3. Press **Download Calendar file**.
4. Open the downloaded `Bloom.ics` file in a compatible calendar application.

The exported file contains your reminder names and schedules.

Imported calendar events do not automatically synchronize with future changes in Bloom.

---

# Troubleshooting

## Add a D1 binding named DB

The Worker cannot access its database.

### Solution

- Open your Worker.
- Navigate to **Bindings**.
- Confirm that a D1 database is connected.
- Confirm that its variable name is exactly `DB`.
- Redeploy if necessary.

## Check the server access code

The access code entered in Bloom does not match your Cloudflare secret.

### Solution

- Open **Settings → Variables and Secrets**.
- Check that the secret is named `ACCESS_CODE`.
- Create a new secret value if you forgot the previous one.
- Enter the new password in Bloom when prompted.

## Server error. Check Worker logs and DB binding

An unexpected server-side exception occurred.

### Solution

1. Open your Worker in Cloudflare.
2. Navigate to **Logs** or **Observability**.
3. Open the live logs.
4. Reproduce the error.
5. Inspect the failed request.

If you are using an older version of Bloom and encounter a TypeError when sending notifications, check that the push request uses:

```javascript
redirect: 'manual',
```

instead of:

```javascript
redirect: 'error',
```

Older Worker compatibility dates may not support the latter without an additional compatibility flag.

## Notifications are not appearing

Check the following:

- Your iPhone is running iOS 16.4 or newer.
- Bloom is installed on your Home Screen.
- Notifications are enabled for Bloom in iOS Settings.
- Your device has an internet connection.
- Your Focus mode is not suppressing notifications.
- Your access code is correct.
- Your Cron Trigger is active.
- Your selected time zone is correct.

Try pressing **Refresh alerts** followed by **Send test alert**.

## Test notifications work, but scheduled notifications do not

This may indicate a scheduler configuration problem.

Verify that your Cron Trigger is:

```cron
* * * * *
```

Wait up to 15 minutes after creating the trigger.

Check the Worker logs for scheduled execution errors.

## Waiting for scheduler

The application has not detected a recent scheduler heartbeat.

Possible causes:

- Missing Cron Trigger
- Cron Trigger still propagating
- Incorrect database binding
- Failed scheduled execution

## Changes are not appearing after an update

1. Confirm that the latest Worker code has been deployed.
2. Close Bloom completely.
3. Reopen it with an active internet connection.
4. Refresh the application.

Avoid clearing website data or uninstalling Bloom before backing up your reminders, as this may remove locally stored data.

---

# Updating Bloom

To update an existing installation:

1. Download the latest `worker.js` from GitHub.
2. Open your Cloudflare Worker.
3. Click **Edit code**.
4. Replace the existing code with the latest version.
5. Click **Deploy**.
6. Reopen Bloom.
7. Refresh alerts and send a test notification.

Keep your existing D1 database, Worker URL, secret and Cron Trigger unless the release notes specify otherwise.

---

# Privacy

Bloom stores information in two locations.

## On your device

- Reminder names
- Reminder categories
- Reminder schedules
- Completion history
- Selected time zone
- Notification access code
- Device identifier

## On your Cloudflare D1 database

- Push subscription endpoints
- Push subscription encryption information
- Reminder dates and times
- Repeat rules
- Recent completion dates
- Time zone
- Server notification keys

Reminder names are not included in notification schedule uploads.

Push notifications use generic messages to avoid displaying sensitive reminder details on the lock screen.

Bloom does not automatically synchronize reminder names between devices.

> [!WARNING]
> Bloom is designed for personal, self-hosted use.
> It does not currently implement individual user accounts or per-user authentication.
> Avoid sharing your server access code publicly.

---

# How It Works

```mermaid
flowchart TD
    A[Phone or Browser] --> B[Bloom PWA]
    B --> C[Local Storage]
    B --> D[Cloudflare Worker]
    D --> E[Cloudflare D1]
    F[Cron Trigger Every Minute] --> D
    D --> G[Web Push Service]
    G --> H[Device Notification]
```

Bloom uses a Cloudflare Worker to serve the frontend and manage notification requests.

A scheduled Cron Trigger checks stored reminder schedules every minute.

When a reminder is due, the Worker sends a Web Push notification to the registered device.

The service worker handles incoming notifications and provides offline access to cached application files.

---

# Project Structure

```text
Bloom/
├── worker.js
├── README.md
└── .gitignore
```

All application components are embedded inside `worker.js`.

| Component | Purpose |
|---|---|
| HTML | Application structure |
| CSS | Interface and responsive design |
| JavaScript | Reminder management |
| Service Worker | Offline access and push notifications |
| Web Manifest | PWA installation |
| Cloudflare Worker | Backend API |
| Cloudflare D1 | Notification storage |
| Cron Trigger | Scheduled reminder checks |
| Web Crypto API | Notification authentication and encryption |

---

# Limitations

- Maximum 500 reminders per device.
- Push notifications require an internet connection.
- Notification delivery is not guaranteed.
- Multiple reminders scheduled for the same minute may produce one combined generic notification.
- Reminder names are stored locally.
- Clearing application data may permanently remove local reminders.
- There is no automatic cross-device synchronization.
- The scheduler checks exact minutes and may miss reminders during service interruptions.
- Cloudflare usage limits apply.

---

# Useful Resources

- [Cloudflare Dashboard](https://dash.cloudflare.com/)
- [Cloudflare Workers Documentation](https://developers.cloudflare.com/workers/)
- [Cloudflare D1 Documentation](https://developers.cloudflare.com/d1/)
- [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
- [Cloudflare Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- [Apple Web Push Documentation](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)

---

# Contributing

Contributions, suggestions and bug reports are welcome.

1. Fork the repository.
2. Create a new branch.
3. Make your changes.
4. Test your changes.
5. Submit a pull request.

If you encounter a problem, open an issue through the [GitHub Issues page](https://github.com/matvejsokels/Bloom/issues).

Do not include passwords, private keys or push subscription URLs in public issues.

---

# Disclaimer

Bloom is a personal organization tool. It is not a medical device and does not provide medical advice.

Notifications may be delayed or missed. Do not rely exclusively on Bloom for critical medical reminders.

---

Developed by [matvejsokels](https://github.com/matvejsokels)

⭐ If you find Bloom useful, consider starring the repository.
