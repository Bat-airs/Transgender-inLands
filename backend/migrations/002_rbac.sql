-- RBAC 权限控制与基于角色晋升的门禁系统（四表模型）

CREATE TABLE IF NOT EXISTS rbac_roles (
  role_code VARCHAR(32) PRIMARY KEY,
  name VARCHAR(64) NOT NULL,
  level INT NOT NULL,
  is_system TINYINT(1) NOT NULL DEFAULT 1,
  description VARCHAR(255) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  KEY idx_rbac_roles_level (level)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rbac_permissions (
  perm_code VARCHAR(64) PRIMARY KEY,
  category VARCHAR(32) NOT NULL,
  name VARCHAR(64) NOT NULL,
  description VARCHAR(255) NOT NULL DEFAULT '',
  KEY idx_rbac_perms_category (category)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rbac_role_permissions (
  role_code VARCHAR(32) NOT NULL,
  perm_code VARCHAR(64) NOT NULL,
  PRIMARY KEY (role_code, perm_code),
  CONSTRAINT fk_rrp_role FOREIGN KEY (role_code) REFERENCES rbac_roles(role_code) ON DELETE CASCADE,
  CONSTRAINT fk_rrp_perm FOREIGN KEY (perm_code) REFERENCES rbac_permissions(perm_code) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rbac_user_roles (
  user_id VARCHAR(48) NOT NULL,
  role_code VARCHAR(32) NOT NULL,
  granted_by VARCHAR(48) NOT NULL DEFAULT 'system',
  reason VARCHAR(160) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, role_code),
  KEY idx_rbac_user_roles_role (role_code),
  CONSTRAINT fk_rur_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_rur_role FOREIGN KEY (role_code) REFERENCES rbac_roles(role_code) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
