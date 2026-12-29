USE roomly;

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
  CONSTRAINT fk_roommate_profile_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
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
  CONSTRAINT fk_roommate_connection_requester FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_roommate_connection_recipient FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT uq_roommate_connection_pair UNIQUE (requester_id, recipient_id),
  INDEX idx_roommate_connection_recipient_status (recipient_id, status, created_at),
  INDEX idx_roommate_connection_requester_status (requester_id, status, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS roommate_messages (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  sender_id INT NOT NULL,
  recipient_id INT NOT NULL,
  body VARCHAR(2000) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at TIMESTAMP NULL,
  CONSTRAINT fk_roommate_message_sender FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_roommate_message_recipient FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_roommate_message_thread (sender_id, recipient_id, created_at),
  INDEX idx_roommate_message_inbox (recipient_id, read_at, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS roommate_blocks (
  blocker_id INT NOT NULL,
  blocked_id INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT fk_roommate_block_blocker FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_roommate_block_blocked FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_roommate_blocked_by (blocked_id, blocker_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS roommate_reports (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  reporter_id INT NOT NULL,
  reported_id INT NOT NULL,
  reason ENUM('harassment', 'spam', 'inappropriate', 'safety', 'other') NOT NULL,
  details VARCHAR(1000) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_roommate_report_reporter FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_roommate_report_reported FOREIGN KEY (reported_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_roommate_report_reported (reported_id, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS roommate_notifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  actor_id INT NULL,
  type ENUM('connection_request', 'connection_accepted', 'message') NOT NULL,
  reference_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at TIMESTAMP NULL,
  CONSTRAINT fk_roommate_notification_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_roommate_notification_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_roommate_notification_inbox (user_id, read_at, created_at)
) ENGINE=InnoDB;
