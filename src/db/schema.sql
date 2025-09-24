DROP DATABASE IF EXISTS usof;
CREATE DATABASE usof CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE usof;

CREATE TABLE users (
  id           BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  login        VARCHAR(50) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  full_name    VARCHAR(100) NOT NULL,
  email        VARCHAR(100) NOT NULL UNIQUE,
  email_confirmed TINYINT(1) NOT NULL DEFAULT 0,
  avatar  VARCHAR(255) NULL,
  avatar_path VARCHAR(255) NULL,
  rating       INT NOT NULL DEFAULT 0,           
  role         ENUM('user','admin') NOT NULL DEFAULT 'user',
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE categories (
  id          BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  title       VARCHAR(100) NOT NULL UNIQUE,
  description TEXT NULL
);

CREATE TABLE posts (
  id           BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  author_id    BIGINT UNSIGNED NOT NULL,
  title        VARCHAR(200) NOT NULL,
  content      TEXT NOT NULL,
  status       ENUM('active','inactive') NOT NULL DEFAULT 'active',
  published_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE post_categories (
  post_id     BIGINT UNSIGNED NOT NULL,
  category_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (post_id, category_id),
  FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
);

CREATE TABLE comments (
  id           BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  post_id      BIGINT UNSIGNED NOT NULL,
  author_id    BIGINT UNSIGNED NOT NULL,
  content      TEXT NOT NULL,
  status       ENUM('active','inactive') NOT NULL DEFAULT 'active',
  published_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE likes (
  id           BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  author_id    BIGINT UNSIGNED NOT NULL,
  target_type  ENUM('post','comment') NOT NULL,
  target_id    BIGINT UNSIGNED NOT NULL,
  type         ENUM('like','dislike') NOT NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_like (author_id, target_type, target_id),
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE tokens (
  id           BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  user_id      BIGINT UNSIGNED NOT NULL,
  purpose      ENUM('password_reset','email_confirm') NOT NULL,
  token        VARCHAR(255) NOT NULL UNIQUE,
  expires_at   DATETIME NOT NULL,
  used         TINYINT(1) NOT NULL DEFAULT 0,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE email_verification_tokens (
  token_hash  CHAR(64) NOT NULL PRIMARY KEY,    
  user_id     BIGINT UNSIGNED NOT NULL,  
  expires_at  DATETIME NOT NULL,
  used_at     DATETIME DEFAULT NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_evt_user
  FOREIGN KEY (user_id) REFERENCES users(id)
  ON DELETE CASCADE,
  INDEX (user_id),
  INDEX (expires_at)
);

CREATE TABLE password_reset_tokens (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  user_id      BIGINT UNSIGNED,
  token_hash   CHAR(64) NOT NULL,        
  expires_at   DATETIME NOT NULL,
  used_at      DATETIME DEFAULT NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_prt_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX (token_hash),
  INDEX (user_id),
  INDEX (expires_at)
);

CREATE TABLE IF NOT EXISTS token_blacklist (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  token_hash  CHAR(64) NOT NULL,                 -- sha256(token) у hex
  expires_at  DATETIME NOT NULL,                 -- коли токен стає нечинним
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_token_blacklist_token_hash (token_hash),
  KEY idx_token_blacklist_expires_at (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

