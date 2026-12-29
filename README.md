# Roomly 2.0 - Find Your Space. Feel at Home.

Roomly is a student accommodation discovery platform. Its first upgrade stage
adds database-backed search, expanded property metadata, pagination and a more
complete responsive landing page while retaining the existing property records.

## Current features

- Search by property name, city, locality, landmark and address
- Filter monthly rent, gender accommodation, property type and room sharing
- Filter AC, food, furnishing, available/full status and amenities
- Sort by rent, rating or dated listings; paginate results
- Open property details, galleries, facilities and explicit unknown-information states
- See popular locations derived from actual property records
- Save shortlist items locally or to MySQL for authenticated users via their PHP session
- View property locations and OpenStreetMap nearby colleges, hospitals, supermarkets,
  bus stops and railway stations (only returned map data is shown)
- Receive and mark booking/visit request notifications as read
- Student, owner and administrator dashboards backed by server-side role checks
- Owner-scoped property, image, room rent/availability, booking and visit-enquiry management
- Property verification submissions with document references and administrator review
- Administrator moderation for users, listings, reviews, bookings and reports, plus statistics and audit activity
- Ask the Roomly Assistant to find database-backed listings by location, budget
  and preferences; it does not generate properties or prices
- Responsive landing page with top-rated homes, owner CTA and honest empty states
- PHP sessions use HttpOnly and SameSite=Lax cookies; passwords use password_hash()
- Prepared statements and validated search parameters

Property fields without source data remain unspecified. The system does not mark
properties verified or available, or invent deposits, room options, reviews or
testimonials.

## Local XAMPP setup

1. Start Apache and MariaDB.
2. Import `schema.sql` for a fresh database.
3. For a fresh import, also run `database/migrations/005_roomly_roles_moderation.sql`.
   For an existing Roomly database, run migrations in order:
   `database/migrations/001_roomly_search.sql`, then
   `database/migrations/002_roomly_search_flags.sql`,
   `database/migrations/003_roomly_booking_reviews.sql`,
   `database/migrations/004_roommate_matching.sql`, and
   `database/migrations/005_roomly_roles_moderation.sql`, and
   `database/migrations/006_roomly_notifications.sql`.
4. Configure `api/config.php` with the local database connection.
5. Place the project under XAMPP `htdocs` and open
   `http://localhost/Internshala_Project/`.

New accounts can select student or owner. Administrator access is never available
at signup; an existing administrator must assign the role in the admin dashboard
or directly through the `user_roles` table. Verification document fields store
references (URLs or identifiers), not uploaded files.

The development MariaDB instance used during implementation runs on port `3307`.
Never commit database credentials; `api/config.php` is ignored by Git.

## Search API

`GET api/properties.php` supports `q`, `city`, `gender`, `property_type`,
`sharing`, `min_price`, `max_price`, `ac`, `food`, `furnished`, `availability`,
`amenities[]`, `sort`, `page` and `per_page`.

Property types and room options are searchable when those details have been
entered for a property. Existing records keep unknown data as unknown until an
owner supplies it.

## Maps, notifications and assistant

The map uses Leaflet and OpenStreetMap tiles, with nearby features queried from
OpenStreetMap's Overpass API within 2 km. Missing coordinates are resolved with
Nominatim. Nearby results are cached in the browser for 12 hours; if location
resolution or the map data service is unavailable, the page says so rather than
showing sample pins. OpenStreetMap attribution is displayed with the map.

The Assistant filters real property rows and their recorded rent, room options
and amenities. Unknown attributes are not treated as confirmed matches.
Notifications are private to the signed-in user and cover booking and visit
request submissions and cancellations.

## Dashboard API

`api/dashboard.php` returns data for the caller's authorized role; `POST` actions
use the session CSRF token. Owner property mutations always verify `owner_id`.
Admin statistics and moderation activity are derived from persisted records only.
Apply the roles/moderation migration before enabling these routes.

## InfinityFree deployment

1. Create a MySQL database in the InfinityFree control panel.
2. Import `schema.sql` in phpMyAdmin.
3. Copy `api/config.example.php` to `api/config.php` and enter the hosting
   database details.
4. Upload the project files to `htdocs`.
5. Open the assigned subdomain. A live hosting URL still needs to be configured.
