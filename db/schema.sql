CREATE TABLE IF NOT EXISTS subscriptions (
  id VARCHAR(36) PRIMARY KEY,
  event_type VARCHAR(100) NOT NULL,
  endpoint_url VARCHAR(500) NOT NULL,
  secret VARCHAR(100),
  rate_limit_per_min INT DEFAULT 60,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_event_type (event_type)
);

CREATE TABLE IF NOT EXISTS events (
  id VARCHAR(36) PRIMARY KEY,
  idempotency_key VARCHAR(100) UNIQUE NOT NULL,
  event_type VARCHAR(100) NOT NULL,
  payload JSON NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_event_type (event_type)
);

CREATE TABLE IF NOT EXISTS delivery_jobs (
  id VARCHAR(36) PRIMARY KEY,
  event_id VARCHAR(36) NOT NULL,
  subscription_id VARCHAR(36) NOT NULL,
  status ENUM('pending','processing','delivered','failed','dead') DEFAULT 'pending',
  attempts INT DEFAULT 0,
  next_attempt_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  last_error TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_status_next (status, next_attempt_at),
  FOREIGN KEY (event_id) REFERENCES events(id),
  FOREIGN KEY (subscription_id) REFERENCES subscriptions(id)
);

CREATE TABLE IF NOT EXISTS dead_letter_queue (
  id VARCHAR(36) PRIMARY KEY,
  delivery_job_id VARCHAR(36) NOT NULL,
  event_id VARCHAR(36) NOT NULL,
  subscription_id VARCHAR(36) NOT NULL,
  payload JSON NOT NULL,
  failure_reason TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (delivery_job_id) REFERENCES delivery_jobs(id)
);