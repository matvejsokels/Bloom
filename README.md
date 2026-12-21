# 🌸 Bloom

A minimal, self-hosted health and reminder planner built with Cloudflare Workers.

## Features
- Weekly and daily calendar
- Recurring reminders
- iPhone push notifications
- Offline support
- Custom time zones
- Calendar export
- Installable progressive web app

## Deployment

1. Create a Cloudflare Worker.
2. Paste the contents of worker.js.
3. Create a Cloudflare D1 database.
4. Bind the database as DB.
5. Create an ACCESS_CODE secret with at least 16 characters.
6. Configure a Cron Trigger using * * * * *.
7. Deploy the Worker.

## iPhone installation

Open the deployed website in Safari and select Share → Add to Home Screen.

## Privacy

Reminder names are stored locally. Notification schedules and push subscription information are stored in Cloudflare D1.

## Disclaimer

Notifications are best-effort and should not be relied upon for critical medical reminders.
