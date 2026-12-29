USE roomly;

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INT NOT NULL,
  role ENUM('student', 'owner', 'admin') NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, role),
  CONSTRAINT fk_user_roles_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_user_roles_role (role)
) ENGINE=InnoDB;

INSERT IGNORE INTO user_roles (user_id, role)
SELECT id, 'student' FROM users;

SET @owner_column_exists = (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'properties' AND column_name = 'owner_id'
);
SET @add_owner_column = IF(
  @owner_column_exists = 0,
  'ALTER TABLE properties ADD COLUMN owner_id INT NULL, ADD INDEX idx_properties_owner (owner_id), ADD CONSTRAINT fk_properties_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE SET NULL',
  'SELECT 1'
);
PREPARE roomly_owner_statement FROM @add_owner_column;
EXECUTE roomly_owner_statement;
DEALLOCATE PREPARE roomly_owner_statement;

SET @moderation_status_exists = (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'property_details' AND column_name = 'moderation_status'
);
SET @add_moderation_status = IF(
  @moderation_status_exists = 0,
  "ALTER TABLE property_details ADD COLUMN moderation_status ENUM('pending', 'approved', 'rejected', 'suspended') NOT NULL DEFAULT 'approved'",
  'SELECT 1'
);
PREPARE roomly_moderation_status FROM @add_moderation_status;
EXECUTE roomly_moderation_status;
DEALLOCATE PREPARE roomly_moderation_status;

SET @moderation_note_exists = (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'property_details' AND column_name = 'moderation_note'
);
SET @add_moderation_note = IF(
  @moderation_note_exists = 0,
  'ALTER TABLE property_details ADD COLUMN moderation_note VARCHAR(1000) NULL',
  'SELECT 1'
);
PREPARE roomly_moderation_note FROM @add_moderation_note;
EXECUTE roomly_moderation_note;
DEALLOCATE PREPARE roomly_moderation_note;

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
  FOREIGN KEY (reviewer_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_verification_status_time (status, submitted_at),
  INDEX idx_verification_owner (owner_id, property_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS verification_documents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  submission_id BIGINT UNSIGNED NOT NULL,
  document_type VARCHAR(80) NOT NULL,
  document_reference VARCHAR(1000) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (submission_id) REFERENCES verification_submissions(id) ON DELETE CASCADE,
  INDEX idx_verification_documents_submission (submission_id)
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
  FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_reports_status_time (status, created_at),
  INDEX idx_reports_target (target_type, target_id)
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
  FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_admin_activity_time (created_at)
) ENGINE=InnoDB;
