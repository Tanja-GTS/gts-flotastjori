# Manager on Duty + Missed Clock-in SMS

This covers two features that work together:

1. **Manager on duty.** A schedule in the app that shows which manager is on duty right now. It replaces the managers' Excel sheet.
2. **Missed clock-in SMS.** If a driver hasn't clocked in 10 minutes after their shift starts, the manager on duty gets one SMS.

**How to use this file:**
- Lines marked **Decision:** are yours to fill in. Where I have a suggestion, it says *(suggested: …)*. If you agree, leave it as it is.
- The codes (A3, B7, …) let us refer to a point without explaining it again.
- Your edits always win over what I wrote.

---

## MVP: get the SMS working first, no design needed (added 30 Nov)

> **Update 30 Nov: the MVP sends an EMAIL, not an SMS, because email is free.** It goes from the same GTS mailbox the driver confirmation emails come from, with the same wording, and the driver's number is a link you can tap to call. Icelandic letters are fine in email, so names are written properly. SMS (Part B, Brevo) comes later if email turns out not to be fast enough. Managers need phone notifications on for this email; see B11.

The calendar and the design system aren't ready, and the SMS doesn't need to wait for them. The MVP keeps the duty schedule in a simple Microsoft List. The managers edit it like a spreadsheet, on a computer or in the Lists app on their phone.

**Who:** the managers for south, who take turns:

| Name | Sign-in | Mobile (for the SMS) |
|---|---|---|
| Sigtryggur | sigtryggur@gts.is | ⬜ |
| Hnikarr | hnikarr@gts.is | ⬜ |
| Jan | jan@gts.is | ⬜ |

**MVP includes:**
1. **The rotation is automatic, and only changes are typed in** (30 Nov):
   - **The pattern** is worked out by the app: weekly turns in a fixed order, handing over Friday 16:00. Nobody types in the normal weeks.
   - **DutyManagers list:** the 3 managers, with name, sign-in, mobile and **Order** (1, 2, 3 = their turn).
   - **DutyChanges list:** only the exceptions, e.g. "Hnikarr, Tue 16:00 – Wed 08:00". **A change always wins over the pattern.** When it ends, the pattern takes over again by itself.
   - **The pattern's starting point** (which Friday the person with Order 1 starts) is an app setting. It only changes if someone joins or leaves.
   - **DutySmsLog list:** filled in by the app, as a record and so the same SMS is never sent twice.
2. **Who can edit:** only these three, set with SharePoint permissions on the list.
3. **Change notices, for now:** Microsoft Lists has built-in rules that email you when a row changes and say who changed it. Each manager switches this on once. The app's bell replaces it in phase 2.
4. **Info line at the top of the app:**
   *"Sigtryggur is on duty · Your next duty starts in 5 days · View/edit"*
   - "Your next duty…" is shown only to the three managers. The app knows who is signed in.
   - In the MVP, **View/edit** opens the Microsoft List. In phase 2 it opens the profile page.
5. **The missed clock-in SMS** (Part B), for south / Strætó drivers only, sent to whoever is on duty.

**Phase 2, after the MVP:**
- **Profile page for the three managers,** with a small calendar of who is on duty. They can make changes there.
- **Bell notices:** the other two get a notice in the bell saying what changed and who did it. This replaces the email rule.
- **Same data:** it uses the same list, so nothing is entered twice.
- **Design:** comes from your design system when it's ready. Parts A4–A9 below describe this phase.

**SMS recipient:** only the manager on duty, never all three (30 Nov). If the list has a gap, the SMS goes to the manager whose duty **ended most recently**, and the app warns about the gap ahead of time.

**Phone numbers:** never written in chat or in this file. Managers' numbers go straight into the Managers list. The test number goes into the app's settings.

**Test first:** test mode stays on until you approve it. Every SMS goes to your test phone, whoever is on duty.

---

## Part A: Manager on duty

### A1. Managers list
Each manager has:
- **Name**
- **Mobile number**, always saved with the country code (e.g. +354 …). A 7-digit number with no code gets +354 added automatically.
- **Email**
- **Can edit the schedule:** yes / no
- **Active:** yes / no. Someone who has left is switched off, not deleted, so the history stays correct.

A manager with no mobile number can't be put on duty. The app says why.

**Decision:** Who adds and removes managers? *(suggested: anyone who can edit the schedule)*

### A2. The normal rotation
- Duty runs one week at a time. The handover is on **Friday at 16:00** (Fri 16:00 → next Fri 16:00).
- The schedule is filled in weeks ahead, e.g. "Week 48: Anna, week 49: Siggi".
- **Decision:** Should the app offer a "repeat this rotation" button (Anna → Siggi → Jón → Anna …) to fill in many weeks at once? *(suggested: yes)*

### A3. Changes to the normal week
- A change covers a set time, e.g. "Siggi covers Tue 26 Nov 16:00 to Wed 27 Nov 08:00".
- **A change always wins over the normal week.**
- When the change ends, duty goes back to the normal week by itself.
- Two changes can't overlap. The app stops you and shows the clash.
- **Decision:** Can a change be any length, from 1 hour to several days? *(suggested: yes, any length, to the nearest 15 minutes)*

### A4. Who is on duty right now
- The top bar shows **"On duty: Anna · +354 …"**, and the number can be tapped to call on a phone.
- It updates by itself at the handover time and when a change starts or ends.
- **Decision:** Is it visible to everyone signed in, or only to managers? *(suggested: everyone signed in)*

### A5. Schedule screen
- A calendar of weeks showing the manager on duty, with changes clearly marked.
- On a phone, a simple list, e.g. "Fri 22 Nov – Fri 29 Nov · Anna".
- Past weeks are read-only. They're the record of who received each alert.
- **Decision:** How far ahead should it show by default? *(suggested: 8 weeks)*
- Design: comes from your design system work.

### A6. Getting started (from Excel)
- The managers paste their current sheet into the app once, to fill in the coming weeks. After that, the app is the only place for the schedule.
- I need a copy of the sheet (or a screenshot) to see its layout.

### A7. Who can edit
- Only managers with **Can edit = yes**. Everyone else sees the schedule but can't change it.
- Sign-in is already switched on in the live app, so the app knows who made each change.

### A8. Change history
- Every change records who made it, when, and what it was before.
- **Decision:** Can people see this history in the app, or is it only kept in the background? *(suggested: a small "history" link on the schedule screen)*

### A9. Bell notifications
- When the schedule changes, the other editors and the managers affected (the person taken off and the person put on) get a notice in the bell.
  - e.g. *"Siggi changed the duty: Tue 26 Nov 16:00 – Wed 27 Nov 08:00 is now Siggi (was Anna)."*
- The person who made the change doesn't get a notice about their own change.
- Each person has their own unread dot. Opening the bell marks the notices as read.
- **Decision:** How long are notices kept? *(suggested: 30 days)*
- **Decision:** Should a manager also get an **email** when they're put on duty at short notice, e.g. within 48 hours? *(suggested: decide later)*

### A10. Gaps (nobody on duty)
- This shouldn't happen. If it does:
  - The app shows a warning on the schedule screen and in the bell **ahead of time**, e.g. "No one on duty Sat 7 Dec 08:00–16:00".
  - **Decision:** Who gets the SMS during a gap? *(you said maybe the previous manager; decide later)*

### A11. Edge cases: duty schedule
| # | Situation | What happens |
|---|---|---|
| A11.1 | A manager is switched off but is still on duty in future weeks | Warning: "Anna is on duty in week 50 but is no longer active" |
| A11.2 | Someone tries to change a past week | Not allowed (read-only) |
| A11.3 | A change is made for duty that has already started | Allowed. It takes effect immediately and the bell notifies the others |
| A11.4 | Two people edit the same week at the same time | The second save gets "This week was just changed by Anna, please reload" instead of silently overwriting |
| A11.5 | Clocks / time zones | Iceland has no summer time, so nothing special is needed |
| A11.6 | **Decision:** Is there one manager on duty for all areas (south, school, airport), or one per area? | *(suggested: one for all, unless you say otherwise)* |

---

## Part B: Missed clock-in SMS

### B1. The rule
**10 minutes after a shift starts**, if the driver assigned to it **has not clocked in**, send **one SMS** to the **manager on duty**.

- Everything is read **directly from Tímon**: the shift plan, the clock-ins, and a final live "is this person at work right now?" check just before sending.
- Our own SharePoint shift times aren't used, so a wrongly entered time in our list can't cause a false alarm.
- The check runs on the server every minute, day and night. Nobody needs to have the app open.
- **Decision:** Is 10 minutes final, or should it be adjustable later? *(suggested: adjustable, starting at 10)*

### B2. The SMS
Wording (from you, 30 Nov):

> 52-B morning shift started at 10:00. The driver Sigurdur Thor Gudmundsson has not clocked in yet. Call driver at +354 812 3456

- This is 125 characters. It fits in **one SMS** as long as there are no Icelandic letters.
- **Driver names:** written without Icelandic letters in the SMS only (í→i, ð→d, þ→th, á→a …). Otherwise one name like "Daníel" turns the SMS into 2 messages and doubles the cost. The name stays recognisable.
- **Decision:** Tímon's shift names are Icelandic, e.g. "Morgun". Should the common ones be translated (Morgun → morning, Kvöld → evening), with any others left as they are? *(suggested: yes)*

- The driver's number always includes the country code, so it can be tapped to call. Foreign numbers work the same way.
- The number comes from Tímon. If Tímon has none, the number from our Drivers list is used.
- If neither has a number, the SMS says *"No phone number on file"*.
- **Language: English** (30 Nov), using the wording above.
  - Icelandic letters such as ð, þ, á, í, ó, ú and ý make an SMS hold only 70 characters instead of 160, so this text would cost 2 messages instead of 1. Æ and ö are fine.
- **Decision:** Sender name shown on the phone, e.g. "GTS"? *(suggested: GTS)*

### B3. When NOT to send
| # | Situation | SMS? |
|---|---|---|
| B3.1 | Shift is **unassigned** in Tímon | **No.** The daily email covers it |
| B3.2 | Driver is clocked in right now, including **still clocked in from the previous shift** | **No** |
| B3.3 | Driver clocked in **early**, before the start time | **No** |
| B3.4 | Driver clocks in at minute 9 | **No** |
| B3.5 | Shift was removed from Tímon before it started | **No** |
| B3.6 | **Decision:** Driver is marked **on leave** in Tímon but still on the shift plan | *(suggested: send anyway. The shift still needs a driver)* |

### B4. When to send
| # | Situation | SMS? |
|---|---|---|
| B4.1 | Driver hasn't clocked in at all, 10 min after start | **Yes** |
| B4.2 | Driver **clocked out between two shifts and didn't clock back in** | **Yes**, for the second shift |
| B4.3 | Shift crosses midnight | **Yes**, works normally |
| B4.4 | Night or weekend | **Yes.** No quiet hours, because the manager on duty covers 24/7 |

### B5. One SMS per shift
- **One SMS per shift, never repeated.** The manager reacts.
- The app saves an "SMS sent" mark, so a restart or an update to the app can't send it again.
- If the driver clocks in after the SMS, nothing more is sent.
  - **Decision:** Should a short "Jón has now clocked in (06:14)" follow-up SMS go out? *(suggested: no. It costs credits, and the badge in the app already shows it)*

### B6. Edge cases: SMS
| # | Situation | What happens |
|---|---|---|
| B6.1 | **Several drivers late at the same time** (e.g. 06:00) | **Decision:** one SMS per driver, or one combined SMS listing everyone with their numbers? *(suggested: one per driver. Easier to tap and call)* |
| B6.2 | Same driver has two shifts at the same time (double-booked) | Only one SMS |
| B6.3 | Driver is **changed in Tímon after the shift started** | The new driver gets a fresh 10 minutes, counted from when they were assigned. One SMS if they don't clock in |
| B6.4 | Shift start time is changed in Tímon after the SMS was sent | No second SMS for the same shift |
| B6.5 | **Tímon is down or not answering** | No SMS, because we can't be sure, so no false alarms. If Tímon is unreachable for more than 15 minutes, one email goes to us (not the manager). **Decision:** OK? |
| B6.6 | The app was restarting or being updated at minute 10 | It catches up as soon as it's back, but only for shifts that started within the last 30 minutes. Older ones are skipped so the manager doesn't get a flood of out-of-date SMS |
| B6.7 | **Brevo is out of SMS credits**, or the SMS fails | It retries a few times. If it still fails, an email goes to the manager on duty with the same text, and to us. A warning is sent when credits are running low, e.g. under 50 |
| B6.8 | Nobody on duty (gap) | See A10, not decided yet |
| B6.9 | Handover happens between minute 0 and minute 10 | The SMS goes to whoever is on duty **when it is sent** |
| B6.10 | The manager on duty has no mobile number | Can't happen, because A1 blocks it |

### B7. Which drivers
- **South / Strætó drivers only** for now (30 Nov), because the three managers on duty are the south managers. Other areas can come later, each with their own managers.

### B8. Record of sent SMS
- Every SMS is saved: time, driver, shift, which manager received it, and whether it was delivered.
- **Decision:** Where can people see it? *(suggested: in the bell for the manager on duty, e.g. "SMS sent: Jón not clocked in for 53 Morgun", plus a simple list on the schedule screen)*

### B11. Email in the MVP
- **Sent from:** the GTS mailbox already used for driver confirmations (Microsoft 365). It's free and stays inside GTS, so it won't end up in spam.
- **To:** the manager on duty's **Email** from DutyManagers. In test mode, it goes to the test address instead.
- **Subject:** *Not clocked in: 52-B Morgun 10:00 – Sigurður Þór Guðmundsson*
- **Body:** the same text as the SMS, with the driver's number as a tap-to-call link.
- ⚠ **Phone alerts:** Outlook's "Focused Inbox" can file automatic emails under "Other", and those don't ping the phone. Each manager should mark the sender as **VIP** (or move it to Focused) and allow Outlook notifications on their phone.
- One email per shift, never repeated, using the same rules as B3–B6.

### B9. Safety switches
- **Test mode:** all SMS go to one test phone instead of the managers. It's used before going live.
- **Off switch:** SMS can be turned off instantly without changing the app. Clock-in badges keep working.

### B10. Cost
- Brevo sells SMS credits in packs of 100. They don't expire.
- Expect roughly 8–15 ISK per SMS (not confirmed for Brevo yet).
- Icelandic letters double or triple this (see B2).

---

## What I need from you

| | Item | Status |
|---|---|---|
| 1 | Friday handover: the exact time and rules (A2) | ✅ Fri 16:00 |
| 2 | Managers: names and sign-ins | ✅ Sigtryggur, Hnikarr, Jan |
| 2b | Managers' mobile numbers, typed straight into the Managers list (not in chat) | ⬜ after testing |
| 3 | Copy or screenshot of the current Excel duty sheet (A6) | ⬜ phase 2 |
| 4 | Brevo can send SMS to Iceland | ✅ Credits still to buy |
| 5 | A test phone number for test mode (B9) | ✅ Your phone, stored in settings |
| 6 | Designs from the design system (A4, A5, A9) | ⬜ phase 2 |
| 7 | The remaining **Decision:** lines above | ⬜ |

## Done when

- [ ] Managers can fill in the rotation and add changes. Only editors can change anything.
- [ ] The top bar shows the right manager on duty, including during a change and after the Friday handover.
- [ ] The others get a bell notice when the schedule changes.
- [ ] In test mode, a driver who hasn't clocked in 10 minutes after the start triggers exactly one SMS to the test phone, with a number that can be tapped to call.
- [ ] No SMS for: unassigned shifts, drivers already clocked in, early clock-ins.
- [ ] An SMS **is** sent for a driver who clocked out between shifts and didn't clock back in.
- [ ] Restarting the app doesn't send any SMS twice.
- [ ] You've approved it, and test mode is switched off.
