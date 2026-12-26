-- Update_25122026_v3: Support SCRIPTER and DATA_CLEANER roles
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('SUPER_ADMIN', 'PROJECT_MANAGER', 'SCRIPTER', 'DATA_CLEANER', 'VIEWER'));

ALTER TABLE project_members DROP CONSTRAINT IF EXISTS project_members_role_check;
ALTER TABLE project_members ADD CONSTRAINT project_members_role_check CHECK (role IN ('PROJECT_MANAGER', 'SCRIPTER', 'DATA_CLEANER', 'VIEWER'));
