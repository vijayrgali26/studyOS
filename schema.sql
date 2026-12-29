CREATE DATABASE IF NOT EXISTS roomly;
USE roomly;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE,
  password VARCHAR(255) NOT NULL,
  phone VARCHAR(20)
);

CREATE TABLE IF NOT EXISTS properties (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  city VARCHAR(100) NOT NULL,
  area VARCHAR(100),
  price DECIMAL(10,2) NOT NULL,
  gender VARCHAR(30) NOT NULL,
  rating DECIMAL(2,1),
  image VARCHAR(500),
  description TEXT,
  owner_id INT NULL,
  INDEX idx_properties_owner (owner_id),
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS property_gallery (
  id INT AUTO_INCREMENT PRIMARY KEY,
  property_id INT NOT NULL,
  image_url VARCHAR(500) NOT NULL,
  FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
  INDEX idx_property_gallery_property (property_id)
);

CREATE TABLE IF NOT EXISTS amenities (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS property_amenities (
  property_id INT NOT NULL,
  amenity_id INT NOT NULL,
  PRIMARY KEY (property_id, amenity_id),
  FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
  FOREIGN KEY (amenity_id) REFERENCES amenities(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS interested_users (
  user_id INT NOT NULL,
  property_id INT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, property_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS property_details (
  property_id INT PRIMARY KEY,
  property_type VARCHAR(30) NOT NULL DEFAULT 'other',
  security_deposit DECIMAL(10,2) NULL,
  furnished_status ENUM('furnished', 'unfurnished', 'unknown') NOT NULL DEFAULT 'unknown',
  food_available TINYINT(1) NULL,
  ac_available TINYINT(1) NULL,
  availability_status ENUM('available', 'full', 'unknown') NOT NULL DEFAULT 'unknown',
  full_address VARCHAR(500) NULL,
  landmark VARCHAR(180) NULL,
  latitude DECIMAL(10,7) NULL,
  longitude DECIMAL(10,7) NULL,
  created_at DATETIME NULL,
  verification_status ENUM('unverified', 'pending', 'verified', 'rejected') NOT NULL DEFAULT 'unverified',
  moderation_status ENUM('pending', 'approved', 'rejected', 'suspended') NOT NULL DEFAULT 'approved',
  moderation_note VARCHAR(1000) NULL,
  FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
  INDEX idx_property_details_type_availability (property_type, availability_status),
  INDEX idx_property_details_created (created_at)
);

CREATE TABLE IF NOT EXISTS property_room_options (
  id INT AUTO_INCREMENT PRIMARY KEY,
  property_id INT NOT NULL,
  sharing_type ENUM('single', 'double', 'triple', 'dormitory') NOT NULL,
  monthly_rent DECIMAL(10,2) NULL,
  has_ac TINYINT(1) NULL,
  available_beds SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
  INDEX idx_room_option_search (sharing_type, has_ac, available_beds),
  INDEX idx_room_option_property (property_id)
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INT NOT NULL,
  role ENUM('student', 'owner', 'admin') NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, role),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_user_roles_role (role)
);

CREATE TABLE IF NOT EXISTS bookings (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  property_id INT NOT NULL,
  room_option_id INT NOT NULL,
  move_in_date DATE NOT NULL,
  status ENUM('pending', 'confirmed', 'rejected', 'cancelled', 'completed') NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
  FOREIGN KEY (room_option_id) REFERENCES property_room_options(id) ON DELETE CASCADE,
  INDEX idx_booking_room_status (room_option_id, status),
  INDEX idx_booking_student_created (student_id, created_at),
  INDEX idx_booking_property_status (property_id, status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS property_visits (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  property_id INT NOT NULL,
  requested_at DATETIME NOT NULL,
  message VARCHAR(1000) NULL,
  status ENUM('pending', 'scheduled', 'declined', 'cancelled', 'completed') NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
  INDEX idx_visit_student_created (student_id, created_at),
  INDEX idx_visit_property_status_time (property_id, status, requested_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS reviews (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  property_id INT NOT NULL,
  rating TINYINT UNSIGNED NOT NULL,
  body VARCHAR(2000) NOT NULL,
  status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
  UNIQUE KEY uq_review_student_property (student_id, property_id),
  INDEX idx_review_property_status_created (property_id, status, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS notifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  property_id INT NULL,
  notification_type VARCHAR(40) NOT NULL,
  title VARCHAR(160) NOT NULL,
  message VARCHAR(500) NOT NULL,
  read_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE SET NULL,
  INDEX idx_notification_user_unread (user_id, read_at, created_at)
) ENGINE=InnoDB;

INSERT IGNORE INTO amenities (name) VALUES
  ('Wi-Fi'), ('Meals'), ('AC'), ('Laundry'), ('Power backup'),
  ('Housekeeping'), ('Gym'), ('Study lounge'), ('CCTV'), ('Common room');

INSERT IGNORE INTO properties (id, name, city, area, price, gender, rating, image, description) VALUES
  (1, 'The Green House', 'Pune', 'Baner', 9800, 'Girls', 4.8,
   'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=900&q=85',
   'A calm, thoughtfully designed home for students close to Pune major colleges and tech parks.'),
  (2, 'Urban Nest', 'Bangalore', 'Koramangala', 12500, 'Co-living', 4.7,
   'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=900&q=85',
   'Modern co-living in the heart of Koramangala with flexible rooms and shared spaces.'),
  (3, 'Campus Corner', 'Delhi', 'North Campus', 8500, 'Boys', 4.6,
   'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=900&q=85',
   'A lively and affordable PG minutes from North Campus.'),
  (4, 'Sunrise Living', 'Mumbai', 'Andheri', 14500, 'Girls', 4.9,
   'https://images.unsplash.com/photo-1493809842364-78817add7ffb?auto=format&fit=crop&w=900&q=85',
   'Premium accommodation for students near Andheri West.'),
  (5, 'The Study Space', 'Hyderabad', 'Gachibowli', 10200, 'Boys', 4.5,
   'https://images.unsplash.com/photo-1560185893-a55cbc8c57e8?auto=format&fit=crop&w=900&q=85',
   'Built around focus and convenience, with quiet rooms and dedicated work areas.'),
  (6, 'Casa Student', 'Pune', 'Kothrud', 7800, 'Co-living', 4.4,
   'https://images.unsplash.com/photo-1560184897-ae75f418493e?auto=format&fit=crop&w=900&q=85',
   'A friendly student home in Kothrud with practical common areas.');

INSERT IGNORE INTO property_amenities (property_id, amenity_id)
SELECT p.id, a.id FROM properties p JOIN amenities a
WHERE (p.id IN (1,4) AND a.name IN ('Wi-Fi','Meals','AC','Laundry','CCTV','Housekeeping'))
   OR (p.id IN (2,5) AND a.name IN ('Wi-Fi','Meals','Laundry','Gym','Study lounge','Power backup'))
   OR (p.id IN (3,6) AND a.name IN ('Wi-Fi','Meals','Laundry','CCTV','Housekeeping','Common room'));

INSERT INTO property_gallery (property_id, image_url)
SELECT p.id, p.image FROM properties p
WHERE p.image IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM property_gallery pg
  WHERE pg.property_id = p.id AND pg.image_url = p.image
);

INSERT INTO property_gallery (property_id, image_url)
SELECT candidates.property_id, candidates.image_url
FROM (
  SELECT 1 AS property_id, 'https://images.unsplash.com/photo-1560185007-c5ca9d2c014d?auto=format&fit=crop&w=700&q=85' AS image_url
  UNION ALL SELECT 1, 'https://images.unsplash.com/photo-1560185008-b033106af5c3?auto=format&fit=crop&w=700&q=85'
  UNION ALL SELECT 2, 'https://images.unsplash.com/photo-1567767292278-a4f21aa2d36e?auto=format&fit=crop&w=700&q=85'
  UNION ALL SELECT 2, 'https://images.unsplash.com/photo-1560184897-ae75f418493e?auto=format&fit=crop&w=700&q=85'
  UNION ALL SELECT 3, 'https://images.unsplash.com/photo-1560185007-5f0bb1866cab?auto=format&fit=crop&w=700&q=85'
  UNION ALL SELECT 3, 'https://images.unsplash.com/photo-1560185127-6ed189bf02f4?auto=format&fit=crop&w=700&q=85'
  UNION ALL SELECT 4, 'https://images.unsplash.com/photo-1560185009-5bf9f2849488?auto=format&fit=crop&w=700&q=85'
  UNION ALL SELECT 4, 'https://images.unsplash.com/photo-1560185127-6ed189bf02f4?auto=format&fit=crop&w=700&q=85'
  UNION ALL SELECT 5, 'https://images.unsplash.com/photo-1560184897-ae75f418493e?auto=format&fit=crop&w=700&q=85'
  UNION ALL SELECT 5, 'https://images.unsplash.com/photo-1560185007-c5ca9d2c014d?auto=format&fit=crop&w=700&q=85'
  UNION ALL SELECT 6, 'https://images.unsplash.com/photo-1560185008-b033106af5c3?auto=format&fit=crop&w=700&q=85'
  UNION ALL SELECT 6, 'https://images.unsplash.com/photo-1560185127-6ed189bf02f4?auto=format&fit=crop&w=700&q=85'
) candidates
JOIN properties p ON p.id = candidates.property_id
WHERE NOT EXISTS (
  SELECT 1 FROM property_gallery pg
  WHERE pg.property_id = candidates.property_id
    AND pg.image_url = candidates.image_url
);

INSERT IGNORE INTO property_details (property_id)
SELECT id FROM properties;

UPDATE property_details d
JOIN property_amenities pa ON pa.property_id = d.property_id
JOIN amenities a ON a.id = pa.amenity_id
SET d.food_available = 1
WHERE a.name = 'Meals' AND d.food_available IS NULL;

UPDATE property_details d
JOIN property_amenities pa ON pa.property_id = d.property_id
JOIN amenities a ON a.id = pa.amenity_id
SET d.ac_available = 1
WHERE a.name = 'AC' AND d.ac_available IS NULL;

CREATE TABLE IF NOT EXISTS roommate_profiles (
  user_id INT NOT NULL PRIMARY KEY,
  city VARCHAR(100) NOT NULL,
  locality VARCHAR(100) NULL,
  budget_min DECIMAL(10,2) NOT NULL,
  budget_max DECIMAL(10,2) NOT NULL,
  college_workplace VARCHAR(180) NULL,
  sharing_preference ENUM('any', 'private_room', 'shared_room') NOT NULL DEFAULT 'any',
  food_preference ENUM('no_preference', 'vegetarian', 'non_vegetarian', 'vegan') NOT NULL DEFAULT 'no_preference',
  sleep_schedule ENUM('flexible', 'early', 'regular', 'night_owl') NOT NULL DEFAULT 'flexible',
  lifestyle_preferences JSON NOT NULL,
  bio VARCHAR(1000) NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_roommate_location_budget (city, budget_min, budget_max)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS roommate_connections (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  requester_id INT NOT NULL,
  recipient_id INT NOT NULL,
  message VARCHAR(500) NULL,
  status ENUM('pending', 'accepted', 'rejected', 'cancelled') NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE KEY uq_roommate_connection_pair (requester_id, recipient_id),
  INDEX idx_roommate_connection_recipient_status (recipient_id, status, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS roommate_messages (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  sender_id INT NOT NULL,
  recipient_id INT NOT NULL,
  body VARCHAR(2000) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at TIMESTAMP NULL,
  FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_roommate_message_thread (sender_id, recipient_id, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS roommate_blocks (
  blocker_id INT NOT NULL,
  blocked_id INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (blocker_id, blocked_id),
  FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS roommate_reports (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  reporter_id INT NOT NULL,
  reported_id INT NOT NULL,
  reason ENUM('harassment', 'spam', 'inappropriate', 'safety', 'other') NOT NULL,
  details VARCHAR(1000) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (reported_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS verification_submissions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  property_id INT NOT NULL,
  owner_id INT NOT NULL,
  status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  owner_note VARCHAR(1000) NULL,
  reviewer_id INT NULL,
  review_note VARCHAR(1000) NULL,
  submitted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME NULL,
  FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (reviewer_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS verification_documents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  submission_id BIGINT UNSIGNED NOT NULL,
  document_type VARCHAR(80) NOT NULL,
  document_reference VARCHAR(1000) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (submission_id) REFERENCES verification_submissions(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS moderation_reports (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  reporter_id INT NOT NULL,
  target_type ENUM('user', 'property', 'review', 'booking') NOT NULL,
  target_id BIGINT UNSIGNED NOT NULL,
  reason VARCHAR(1000) NOT NULL,
  status ENUM('open', 'reviewed', 'dismissed', 'actioned') NOT NULL DEFAULT 'open',
  admin_note VARCHAR(1000) NULL,
  reviewed_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME NULL,
  FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_moderation (
  user_id INT NOT NULL PRIMARY KEY,
  status ENUM('active', 'suspended') NOT NULL DEFAULT 'active',
  note VARCHAR(1000) NULL,
  updated_by INT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS admin_activity (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  admin_id INT NOT NULL,
  action VARCHAR(100) NOT NULL,
  target_type VARCHAR(40) NOT NULL,
  target_id BIGINT UNSIGNED NULL,
  summary VARCHAR(500) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;
