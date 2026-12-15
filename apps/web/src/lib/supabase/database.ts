export type Role = "owner" | "admin" | "manager" | "viewer";

type ReadOnlyTable<Row> = { Row: Row; Insert: never; Update: never; Relationships: [] };

export type Database = {
  public: {
    Tables: {
      profiles: ReadOnlyTable<{ id: string; created_at: string }>;
      agencies: ReadOnlyTable<{
        id: string;
        name: string;
        timezone: string;
        created_at: string;
      }>;
      memberships: ReadOnlyTable<{
        id: string;
        agency_id: string;
        user_id: string;
        role: Role;
        finance_access: boolean;
        revoked_at: string | null;
        created_at: string;
      }>;
    };
    Views: Record<never, never>;
    Functions: {
      create_workspace: {
        Args: { p_name: string; p_request_id: string };
        Returns: string;
      };
      update_workspace_membership: {
        Args: {
          p_agency_id: string;
          p_user_id: string;
          p_role: Exclude<Role, "owner"> | null;
          p_finance_access: boolean;
        };
        Returns: undefined;
      };
    };
    Enums: { workspace_role: Role };
    CompositeTypes: Record<never, never>;
  };
};
