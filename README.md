# Pratyagra Operations Portal

A web portal for Pratyagra Education Foundation: students, volunteers, classes, attendance, assessments,
volunteer training, events and reports, with a separate login for every person.

Built with React (Vite) on Supabase (Postgres + login). It is a static site, so it can be hosted free.

## Who sees what

| Role | Access |
|---|---|
| Admin | Everything, including Setup (centres, programs, partners) and Logins |
| Board | All records, read and write. No Setup or Logins |
| Centre Lead | Everything for one centre |
| Volunteer | Only the classes assigned to them and the students in those classes. Never family or contact details |
| Partner | Read-only attendance and assessments for the centres or programs listed under Setup > Partners > Access |

These rules are enforced in the database (`supabase/schema.sql`, row-level security), not just in the screens.
Someone who signs up without being approved sees a "Waiting for access" page and no data.

**One person, two roles.** Each login has one main role. An admin, board member or centre lead who also teaches
can be linked to their volunteer record under **Logins** (the *Volunteer record* field). The same login then also
gets a **My training** page and counts as that volunteer for hours, training and feedback. Being centre lead of two
centres on one login is not supported.

## How people get a login

Nobody signs themselves up, and no email is involved.

1. An admin or board member opens **Logins > Create login**, or a centre lead clicks **Give login** next to one of
   their volunteers.
2. They choose a login name (for example `asha.rao`) and a first password. The portal suggests one.
3. They pass the login name and password to the person, who signs in and can change the password with
   **Change password** at the bottom of the menu.

Who can create what: admins create any login; board members any login except Admin; centre leads only volunteer
logins for volunteers of their own centre. The same people can **Reset password** for the logins they may create.
There is no "forgot password" email: a forgotten password is reset by one of them.

Marking a volunteer **Inactive** switches their login off. An admin can switch any login off under Logins.

### IDs

Every person has one ID, given automatically:

| Who | ID looks like |
|---|---|
| Admin team and board | `PEF01BD` |
| Centre leads | `PEF01L` |
| Partner logins | `PEF01P` |
| Volunteers | `PEF0001V` (from the volunteer record; `BPL0001V` if added under a centre) |
| Students | `BPL0001S` (centre code first) |

If no login name is typed when a login is created, the ID is the login name (capitals or not). An admin can
correct an ID under Logins > Edit.

### Deleting

Lists show a **Delete** link next to **Edit** for anyone allowed to delete that kind of record. Students,
volunteers, centres, programs, partners and logins can be deleted only by an admin. A record that other records
depend on (a centre with students, for example) cannot be deleted; mark it inactive instead. Deleting a login
removes the ability to sign in and keeps everything that person entered.

## Attendance

Pick a class and a month. Each class date is a column. Click a box to cycle: **X** (present), **AB** (absent), blank.
Click a date heading for topics covered, a substitute volunteer, or to fill all blanks at once.
A substitute can mark only the date they were named on.

## Training

- **Trainings** is the catalogue. The admin team adds a training (name, what it covers, a link to the material).
- **Assign** chooses which volunteers have to do it. Centre leads can assign and tick off their own volunteers
  (volunteers whose *Home centre* is their centre).
- **Tracker** shows every volunteer against every training: not assigned, To do, or Done. Click to change.
- **Sessions** are live meetings. If a session is linked to a training, everyone marked present is recorded as
  having completed that training.
- Volunteers see their own list, with due dates and material links, and can leave feedback on sessions they attended.

## Updates

A notice board. Everyone except partner logins has an **Updates** page; the menu shows how many are unread.

- **Posting:** admins and board members can post to everyone, to a team (any mix of Volunteers, Centre leads,
  Board, Admin team, Partners, optionally limited to one centre), or to people they tick by name. Centre leads can
  post to the volunteers and leads of their own centre, or to selected volunteers of their centre.
- **Reading:** a post is marked as read when the person opens the Updates page. The person who posted it, and the
  admin team and board, see a "Seen by" count.
- A post can be pinned to stay at the top, edited, or deleted by whoever posted it (or the admin team and board).
- This is one-way. There are no replies or private chat.

## Calendar and class times

- A class has days of the week and a **start time in India time**. Only that centre's lead (or an admin) can set
  or change them. The class volunteer can **Ask to change time** from their home page; the centre lead sees the
  request at the top of Classes and approves or declines it. Approving updates the class.
- **Calendar** shows classes, tasks due, training sessions and events in month, week or day view. Class times are
  shown on each viewer's own clock. Volunteers see their own schedule; centre leads switch between **My schedule**
  and **Whole centre**; the admin team and board pick any centre or all of them.

## Email reminders

Off until an admin switches them on under **Setup > Email**, and until the sending script is running.

- The database prepares the emails; a Google Apps Script running under the sending Gmail account collects and
  sends them once an hour. One-time setup steps are at the top of `email/apps-script.gs`.
- Each person gets at most one summary a day (classes today, attendance not marked yesterday, tasks, unread
  updates, trainings; for centre leads also waiting time-change requests and the monthly checklist), plus an
  email when a task is given to them, sent back, or handed in to them.
- Emails go to the address on the volunteer record, or to one the person sets under **Email reminders** at the
  bottom of the menu, where they can also switch them off.
- A free Gmail account may send to about 100 recipients a day from a script; the daily cap in Setup is 90.

## Tasks

For work that is not a class: a social media post, a report, a lesson plan.

- **Giving a task:** admins and board members can give a task to anyone with a login. Centre leads can give tasks
  to volunteers of their own centre. A task has a title, details, a type (Social media, Program, General) and a due date.
- **Doing it:** the person opens the task from **Tasks** (the menu shows how many are waiting), adds notes, links
  and files, then clicks **Hand in**.
- **Reviewing:** whoever gave the task can **Ask for changes** with a note, or **Mark done**.
- **Who sees a task:** the person it was given to, whoever gave it, and the admin team and board. Nobody else.
- **Files** are kept in a private Supabase Storage bucket called `task-files`, up to 20 MB each. The free plan
  includes 1 GB of storage in total, so share large videos as a link instead.

## Class feedback (under Tasks)

- **What it is:** someone observes a volunteer's class and fills in a feedback form, three times a year:
  **Baseline**, **Midline** and **Endline**. It is a tab of **Tasks**, not a separate menu item.
- **Setting one up:** admins and board members for any volunteer; centre leads for volunteers of their own centre.
  Choose **I will observe**, or **Ask someone else** for a peer observation (any volunteer, of any centre).
- **Filling it in:** only the observer can. Seven ratings from 1 to 5 with comments, three written answers and the
  date of the class. **Save for later** keeps a draft; **Hand in** locks it. The menu count on Tasks includes these.
- **Sharing:** the volunteer who was observed sees nothing until a centre lead or board member clicks
  **Share with volunteer**. It can be taken back, or sent back to the observer to redo.
- **The form:** the admin team and board can change the questions with **Edit the form**. Feedback already handed
  in keeps the wording it was given under.
- Database script: `supabase/migrations/028_class_feedback.sql`.

## One-time setup

1. **Database.** In a new Supabase project, open SQL Editor, paste `supabase/schema.sql`, and run it.
   Then run each file in `supabase/migrations/` in order.
2. **Switch off self sign-up** (Authentication > Sign In / Providers > "Allow new users to sign up"). The portal
   has no sign-up page, and this stops anyone creating a stray account through Supabase directly. A stray account
   would have no role and see nothing, but it is tidier to block it.
3. **Site URL** (Authentication > URL Configuration): set it to the address where the portal is hosted.
4. **First admin.** In SQL Editor run this once, with your own login name, password and name:
   ```sql
   select app.create_first_admin('your.name', 'a-password-you-choose', 'Your Full Name');
   ```
   Sign in to the portal with that login name and password. Create every other login from the portal.
5. Login names are stored as `name@portal.pratyagra.org`, an address that receives no mail. To use a different
   domain, change it in `supabase/migrations/003_logins_created_by_staff.sql` and `src/lib/util.ts`.
6. In the portal, open **Setup** and add centres, programs, partners and the names of the five core trainings.

## Hosting

The project URL and publishable key are in `.env.production`. Both are safe to publish; access is controlled by
the database rules. Never put the Supabase **secret** key or database password in this repository.

- **Cloudflare Pages / Vercel / Netlify:** connect the GitHub repository. Build command `npm run build`,
  output folder `dist`. `public/_redirects` and `vercel.json` already send every path to the app.
- The logo is `public/logo.jpg`. Replace that file to change it.
- If the site is served from a sub-folder (GitHub Pages serves a repository at `/repo-name/`), build with
  `VITE_BASE=/repo-name/ npm run build`.

## Running it on your computer

```bash
npm install
cp .env.production .env.local   # point local runs at the project
npm run dev
```

## Things to know on Supabase's free plan

- A project with no activity for a week is paused. Open the dashboard and press Restore, or sign in to the portal
  weekly during holidays.
- There are no automatic backups. Export the data regularly (Database > Backups is paid; use Table Editor export
  or `pg_dump`). This is children's data, so decide who is responsible for it.

## Where things are

- `supabase/schema.sql` : tables, access rules, report views
- `supabase/migrations/` : later database changes, run in order after `schema.sql`
- `src/components/Logins.tsx` : create login, reset password, change own password
- `supabase/tests/` : checks that each role sees only what it should
- `src/pages/` : one file per screen
- `src/components/Crud.tsx` : the shared list-and-form used by most screens
- `src/lib/auth.tsx` : sign-in state and the current person's role
