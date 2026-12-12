# A school calendar for Homework

Bobby can show assignments alongside personal tasks and answer “What math homework is due tomorrow?” using a private local copy. Myles can check off work on Bobby. Only Classroom knows whether an assignment has been submitted. Bobby never writes back to school.

## Automatic updates after one parent setup

Use this only when the school permits an approved desktop account to sync class calendars. The Pi reads selected calendars from [Evolution Data Server](https://gnome.pages.gitlab.gnome.org/evolution-data-server/libecal/class.Client.html). The [desktop account manager](https://help.gnome.org/gnome-help/accounts-add.html) owns Google authentication and any renewed sign-in. Bobby never sees the Google password or tokens. Google lists [which items reach Classroom calendars](https://support.google.com/edu/classroom/answer/6272985). Assignments without dates need another approved source.

1. Sync the current code and use **Install school calendar tools** in Mission Control step 8. This installs the Debian packages evolution-data-server, gir1.2-ecal-2.0, gnome-online-accounts, gnome-online-accounts-gtk and python3-icalendar. Use the Pi desktop session, not a remote root shell.
2. Open **School Calendar Setup** on the Pi desktop. Choose setup, open Online Accounts and add the school account only if authorized. Review the requested permissions and enable only Calendar. Do not continue if Google or the district blocks access. Never use a personal account to bypass the restriction.
3. Choose just class calendars and label them. All dated events on those calendars can appear, including non-assignment events. Do not select personal calendars. A per-user timer checks every 15 minutes while the desktop session is running. Upstream changes can take longer. The timestamp records the local read, not a guaranteed Google refresh. A failed refresh preserves the last copy. Reconnect if the account expires.
4. Use **School Calendar Setup → Disconnect** to stop the timer and erase the school copy. Remove the account separately in desktop settings.

If a managed account cannot sync, an authorized file feed can supply the fallback below. For a manual snapshot use **Family → School calendar and nearby places** on the laptop. Disconnect automatic updates first. No class data needs to be committed.

## Why there's no Google sign-in button

The district's private calendar link setting and third-party app authorization are different controls. An authorized app would normally use a browser and Google's [Calendar API read-only scopes](https://developers.google.com/calendar/api/auth), with access permitted by the district. **Google's [API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy) advises against Google Sign-In and account-linked OAuth APIs for apps primarily directed at children.** This applies to Bobby as designed. A parent holding the developer key does not remove that issue.

- [SFUSD's review process](https://www.sfusd.edu/learning/resources-learning/approved-digital-tools-apps-sfusd-students/approval-process) routes site requests through principals. Ask the teacher or principal about an approved family assignment feed. An administrator can [review third-party access](https://support.google.com/edu/classroom/answer/15163043?hl=en-GB), but that alone does not change Google's developer policy.
- [Classroom calendars](https://support.google.com/edu/classroom/answer/6272985) show work with due dates and can also contain other events. A teacher can invite a guardian to [daily or weekly email summaries](https://support.google.com/edu/classroom/answer/6386354?hl=en), including missing and upcoming work. A parent can use these to prepare a short task list without giving Bobby mailbox access.
- If SFUSD permits [calendar export](https://support.google.com/calendar/answer/37111?hl=en) and using a private local copy, import only the class calendars you need. If export is disabled, respect that setting. Use permitted family-created tasks instead.

A question to send to the school would be “Is there an approved way for our family to receive an updated list of assignment titles, subjects and due dates for home planning? We'd like to avoid sharing passwords, linking a third-party app or copying grades, messages or class rosters.”

## Set up a private local copy

These commands run on the Pi, outside the project checkout. Keep real school files out of Git, logs, screenshots, QA fixtures and cloud drives.

```sh
install -d -m 700 ~/.config/heybobby/school-input
cd ~/bobby
```

Place one or more files in that folder. A parent CSV needs no extra packages. Use a stable, unique ID per assignment to preserve checks when a deadline changes. The dates below are fictional. Use current dates.

```csv
id,subject,title,due
math-07,Math,Decimal puzzle,2026-12-14T15:00
science-09,Science,Sketch the rock cycle,2026-12-15
```

For permitted ICS files, install the reader only on the Pi that needs it.

```sh
~/bobby/venv/bin/python -m pip install icalendar
```

Rename individual calendars to short subject names such as `Science.ics`. The reader uses the event start time and keeps one-off events with a **Due:** prefix. Check your actual export. For files that only contain assignments but use another title format, pass `--all-events`. Recurring series are skipped. No descriptions, links, attendee lists, school account IDs or grades are needed. Review titles and file names before importing.

```sh
~/bobby/venv/bin/python ~/bobby/bobby_school.py --folder ~/.config/heybobby/school-input
```

Each successful refresh replaces the previous school list. Update all the selected files together. An empty folder or a parse failure leaves the previous copy in place. A valid file with zero matching events clears the list. Check the reported count. The Homework page refreshes within a minute. It uses the newest input file timestamp and marks copies over 24 hours old. Individual files can be older. The calendar covers the past seven days through 30 days ahead in San Francisco time.

If a parent or an approved school tool regularly replaces those files, an optional entry in the Pi user's `crontab -e` re-reads them every 15 minutes.

```cron
*/15 * * * * "$HOME/bobby/venv/bin/python" "$HOME/bobby/bobby_school.py" --folder "$HOME/.config/heybobby/school-input" >/dev/null
```

This refreshes local files only. It cannot download changes from Google. Remove the scheduled entry before disconnecting. Delete the source copies separately and clear Bobby's private cache with `~/bobby/venv/bin/python ~/bobby/bobby_school.py --forget`.

## Try it

- “What assignments are due today?”
- “What's due next week?”
- “What science homework is due Friday?”
- “What homework is overdue?”

The answers cover unchecked items on the saved school calendars. Overdue means an earlier calendar day. Bobby cannot infer whether work is missing or graded. Personal homework remains separate. The local query code does not send the agenda to a model or a cloud voice. A cloud speech recognizer can still hear the spoken question. Use touch for private information.

The school list lives outside shared cards and general API snapshots. The local HUD requests it through a loopback-only route disabled in QA. As with other material visible on the display, trusted scripts running in the same page and people in the room could see it. Avoid untrusted mini-apps on a device holding school data.

Run the fictional checks from the repository root with `PYTHONPATH=pi python3 -m unittest discover -s tests -p test_school.py` and `node tests/school-browser.js`.
