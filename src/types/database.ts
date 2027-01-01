// Row, Insert and Update types for the tables, views and functions the client
// uses. Originally generated, then kept in step by hand as migrations landed.
//
// Verified against the production schema (fznliobjdeeyhictbepl, migrated
// through 0047) on 2026-09-20: every table here matches column for column,
// Insert and Update required-ness included, and all five RPCs the repositories
// call are typed. The reviews types went with 0045.
//
// It differs from a fresh `supabase gen types` on purpose, so do not paste the
// generator's output over this file:
//
//   * `conversation_list` and `reports_queue` have hand-tightened nullability.
//     The generator emits every view column as nullable, because Postgres
//     cannot infer NOT NULL through a view.
//   * `banned_terms`, `deleted_account_cooldowns` and `signup_email_exceptions`
//     are left out. They are revoked from client roles, so a type for them
//     would only invite a query that fails on privileges.
//   * The server-side helpers (`contains_banned_term`, `hash_signup_email`,
//     `hook_restrict_signup_email`, `is_blocked`, `signup_cooldown_window`) are
//     left out for the same reason: nothing on the client may call them.
//
// After a migration that touches a client-facing table, regenerate to a scratch
// file and copy across only what changed:
//   npx supabase gen types typescript --project-id fznliobjdeeyhictbepl
//
// Boundary rule: only src/repositories/ imports these types.
// Screens and hooks speak domain types from src/types/index.ts, never row types.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      blocks: {
        Row: {
          blocked_id: string
          blocker_id: string
          created_at: string
        }
        Insert: {
          blocked_id: string
          blocker_id: string
          created_at?: string
        }
        Update: {
          blocked_id?: string
          blocker_id?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "blocks_blocker_id_fkey"
            columns: ["blocker_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blocks_blocked_id_fkey"
            columns: ["blocked_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_hides: {
        Row: {
          user_id: string
          partner_id: string
          listing_id: string | null
          hidden_at: string
        }
        Insert: {
          user_id: string
          partner_id: string
          listing_id?: string | null
          hidden_at?: string
        }
        Update: {
          user_id?: string
          partner_id?: string
          listing_id?: string | null
          hidden_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_hides_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      follows: {
        Row: {
          created_at: string
          followee_id: string
          follower_id: string
        }
        Insert: {
          created_at?: string
          followee_id: string
          follower_id: string
        }
        Update: {
          created_at?: string
          followee_id?: string
          follower_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "follows_follower_id_fkey"
            columns: ["follower_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "follows_followee_id_fkey"
            columns: ["followee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      listing_edit_requests: {
        Row: {
          created_at: string
          id: string
          listing_id: string
          proposed_category: string | null
          proposed_condition: string | null
          proposed_image_urls: string[] | null
          proposed_thumb_urls: string[] | null
          proposed_title: string | null
          requester_id: string
          reviewed_at: string | null
          status: string
        }
        Insert: {
          created_at?: string
          id?: string
          listing_id: string
          proposed_category?: string | null
          proposed_condition?: string | null
          proposed_image_urls?: string[] | null
          proposed_thumb_urls?: string[] | null
          proposed_title?: string | null
          requester_id: string
          reviewed_at?: string | null
          status?: string
        }
        Update: {
          created_at?: string
          id?: string
          listing_id?: string
          proposed_category?: string | null
          proposed_condition?: string | null
          proposed_image_urls?: string[] | null
          proposed_thumb_urls?: string[] | null
          proposed_title?: string | null
          requester_id?: string
          reviewed_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "listing_edit_requests_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "listing_edit_requests_requester_id_fkey"
            columns: ["requester_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      listings: {
        Row: {
          // Absent when reading from a deployment before ranked search.
          course_code?: string | null
          category: string | null
          condition: string | null
          created_at: string
          description: string | null
          edited_at: string | null
          id: string
          image_urls: string[]
          is_free: boolean
          is_trade: boolean
          pickup: string | null
          price: number
          removed_at: string | null
          seller_id: string
          status: string
          thumb_urls: string[]
          title: string
          views: number
        }
        Insert: {
          course_code?: string | null
          category?: string | null
          condition?: string | null
          created_at?: string
          description?: string | null
          edited_at?: string | null
          id?: string
          image_urls?: string[]
          is_free?: boolean
          is_trade?: boolean
          pickup?: string | null
          price?: number
          removed_at?: string | null
          seller_id: string
          status?: string
          thumb_urls?: string[]
          title: string
          views?: number
        }
        Update: {
          course_code?: string | null
          category?: string | null
          condition?: string | null
          created_at?: string
          description?: string | null
          edited_at?: string | null
          id?: string
          image_urls?: string[]
          is_free?: boolean
          is_trade?: boolean
          pickup?: string | null
          price?: number
          removed_at?: string | null
          seller_id?: string
          status?: string
          thumb_urls?: string[]
          title?: string
          views?: number
        }
        Relationships: [
          {
            foreignKeyName: "listings_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      message_reactions: {
        Row: { id: string; message_id: string; user_id: string; emoji: string | null; updated_at: string }
        Insert: { id?: string; message_id: string; user_id: string; emoji?: string | null; updated_at?: string }
        Update: { message_id?: string; user_id?: string; emoji?: string | null; updated_at?: string }
        Relationships: [
          {
            foreignKeyName: "message_reactions_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          body: string
          created_at: string
          id: string
          listing_id: string | null
          read_at: string | null
          reply_to_id?: string | null
          receiver_id: string
          sender_id: string
        }
        Insert: {
          body: string
          created_at?: string
          id?: string
          listing_id?: string | null
          read_at?: string | null
          reply_to_id?: string | null
          receiver_id: string
          sender_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          listing_id?: string | null
          read_at?: string | null
          reply_to_id?: string | null
          receiver_id?: string
          sender_id?: string
        }
        Relationships: [
          {
            // ON DELETE SET NULL as of 0051 (CASCADE from 0001). Row types
            // cannot express that, so it is noted here: deleting a listing no
            // longer deletes the conversation about it — listing_id goes null
            // and the thread falls into the partner's listing-less bucket. A
            // null listing_id therefore means "no listing, or not any more",
            // not only "this was never about a listing".
            foreignKeyName: "messages_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_reply_to_id_fkey"
            columns: ["reply_to_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_receiver_id_fkey"
            columns: ["receiver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_search_alerts: {
        Row: {
          categories: string[]
          condition: string | null
          created_at: string
          id: string
          price_max: number | null
          price_min: number | null
          query: string
          user_id: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      notifications: {
        Row: {
          actor_id: string | null
          changes: string[] | null
          created_at: string
          id: string
          listing_id: string | null
          read: boolean
          read_at: string | null
          type: string
          user_id: string
        }
        Insert: {
          actor_id?: string | null
          changes?: string[] | null
          created_at?: string
          id?: string
          listing_id?: string | null
          read?: boolean
          read_at?: string | null
          type: string
          user_id: string
        }
        Update: {
          actor_id?: string | null
          changes?: string[] | null
          created_at?: string
          id?: string
          listing_id?: string | null
          read?: boolean
          read_at?: string | null
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      // MANUAL ADDITION (pending regen): 0056. SELECT-only for the owner;
      // writes go through set_message_push_enabled(). push_installations and
      // push_outbox are revoked from client roles and deliberately absent.
      push_preferences: {
        Row: {
          message_push_enabled: boolean
          saved_listing_push_enabled: boolean
          updated_at: string
          user_id: string
        }
        Insert: {
          message_push_enabled?: boolean
          saved_listing_push_enabled?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          message_push_enabled?: boolean
          saved_listing_push_enabled?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_preferences_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_color: string | null
          avatar_url: string | null
          bio: string | null
          created_at: string
          id: string
          initials: string | null
          location: string | null
          name: string
          program: string | null
          reply_time: string | null
          verified: boolean
          year: number | null
        }
        Insert: {
          avatar_color?: string | null
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          id: string
          initials?: string | null
          location?: string | null
          name: string
          program?: string | null
          reply_time?: string | null
          verified?: boolean
          year?: number | null
        }
        Update: {
          avatar_color?: string | null
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          id?: string
          initials?: string | null
          location?: string | null
          name?: string
          program?: string | null
          reply_time?: string | null
          verified?: boolean
          year?: number | null
        }
        Relationships: []
      }
      reports: {
        Row: {
          created_at: string
          id: string
          note: string | null
          reason: string
          reporter_id: string | null
          resolution_note: string | null
          resolved_at: string | null
          status: string
          target_listing_id: string | null
          target_type: string
          target_user_id: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          note?: string | null
          reason: string
          reporter_id?: string | null
          resolution_note?: string | null
          resolved_at?: string | null
          status?: string
          target_listing_id?: string | null
          target_type: string
          target_user_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          note?: string | null
          reason?: string
          reporter_id?: string | null
          resolution_note?: string | null
          resolved_at?: string | null
          status?: string
          target_listing_id?: string | null
          target_type?: string
          target_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reports_reporter_id_fkey"
            columns: ["reporter_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_target_user_id_fkey"
            columns: ["target_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_target_listing_id_fkey"
            columns: ["target_listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_listings: {
        Row: {
          created_at: string
          listing_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          listing_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          listing_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_listings_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saved_listings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      // One row per (listing, partner) thread — regrouped by 0051, superseding
      // 0026's one-row-per-person. Same columns either way, so this type is
      // unchanged; only how many rows come back is.
      conversation_list: {
        Row: {
          body: string
          created_at: string
          id: string
          listing_id: string | null
          partner_id: string
          read_at: string | null
          reply_to_id?: string | null
          receiver_id: string
          sender_id: string
          unread_count: number
        }
        Relationships: []
      }
      // service_role only (see 0012's revoke) — no repository queries it; kept
      // here for schema fidelity with what a real gen-types run would emit.
      reports_queue: {
        Row: {
          account_deleted: boolean
          created_at: string
          id: string
          listing_deleted: boolean
          note: string | null
          current_listing_title: string | null
          current_reporter_name: string | null
          current_reporter_email: string | null
          current_target_user_name: string | null
          current_target_user_email: string | null
          original_target_user_id: string | null
          target_mismatch: boolean | null
          photos_pending: number
          photos_saved: number
          reason: string
          reporter_email: string | null
          reporter_id: string | null
          reporter_name: string | null
          resolution_note: string | null
          resolved_at: string | null
          status: string
          target_listing_id: string | null
          target_listing_seller_id: string | null
          target_listing_title: string | null
          target_type: string
          target_user_email: string | null
          target_user_id: string | null
          target_user_name: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      subscribe_saved_search: {
        Args: {
          p_query: string
          p_categories?: string[]
          p_price_min?: number
          p_price_max?: number
          p_condition?: string
        }
        Returns: string
      }
      search_listings: {
        Args: {
          p_query?: string
          p_categories?: string[]
          p_price_min?: number
          p_price_max?: number
          p_condition?: string
          p_sort?: string
          p_limit?: number
          p_offset?: number
        }
        Returns: { listing_id: string; course_code: string | null; fuzzy: boolean }[]
      }
      listing_category_counts: {
        Args: Record<PropertyKey, never>
        Returns: { category: string; item_count: number }[]
      }
      get_release_controls: {
        Args: Record<PropertyKey, never>
        Returns: {
          minimum_version: string
          signup_paused: boolean
          posting_paused: boolean
          messaging_paused: boolean
          paused_categories: string[]
        }[]
      }
      set_message_reaction: {
        Args: { p_message_id: string; p_emoji: string | null }
        Returns: undefined
      }
      increment_listing_views: {
        Args: { listing_id: string }
        Returns: undefined
      }
      my_listing_save_counts: {
        Args: Record<PropertyKey, never>
        Returns: { listing_id: string; saves: number }[]
      }
      delete_current_account: {
        Args: { expected_user_id: string }
        Returns: undefined
      }
      delete_own_account: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      is_listing_engaged: {
        Args: { p_listing_id: string }
        Returns: boolean
      }
      apply_listing_edit: {
        Args: { p_edit_id: string }
        Returns: undefined
      }
      // MANUAL ADDITION (pending regen): 0033's Blocked-users list RPC.
      my_blocked_users: {
        Args: Record<PropertyKey, never>
        Returns: {
          blocked_id: string
          name: string
          initials: string | null
          avatar_url: string | null
          avatar_color: string | null
          blocked_at: string
        }[]
      }
      // MANUAL ADDITION (pending regen): 0056's client RPCs. The worker RPCs
      // (push_claim_*/push_finalize_*) are service_role only and left out.
      register_push_installation: {
        Args: {
          p_expo_push_token: string
          p_platform: string
          p_installation_id?: string | null
          p_capability?: string | null
        }
        Returns: {
          installation_id: string
          installation_generation: number
          capability: string
        }[]
      }
      confirm_push_installation: {
        Args: { p_installation_id: string; p_generation: number; p_capability: string }
        Returns: boolean
      }
      confirm_push_installation_v2: {
        Args: { p_installation_id: string; p_generation: number; p_capability: string }
        Returns: boolean
      }
      confirm_push_installation_v3: {
        Args: { p_installation_id: string; p_generation: number; p_capability: string }
        Returns: boolean
      }
      revoke_push_installation: {
        Args: { p_installation_id: string; p_generation: number; p_capability: string }
        Returns: boolean
      }
      set_saved_listing_push_enabled: {
        Args: { p_enabled: boolean }
        Returns: boolean
      }
      set_message_push_enabled: {
        Args: { p_enabled: boolean }
        Returns: boolean
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DefaultSchema = Database['public']

// Row aliases used by mappers and repositories.
export type ProfileRow = DefaultSchema['Tables']['profiles']['Row']
export type ListingRow = DefaultSchema['Tables']['listings']['Row']
export type SavedListingRow = DefaultSchema['Tables']['saved_listings']['Row']
export type MessageRow = DefaultSchema['Tables']['messages']['Row']
// One inbox thread — a (listing, partner) pair since 0051: that thread's last
// message columns plus partner_id/unread_count.
// A strict superset of MessageRow, so mappers accept it as a last message.
export type ConversationListRow = DefaultSchema['Views']['conversation_list']['Row']
export type NotificationRow = DefaultSchema['Tables']['notifications']['Row']
export type BlockRow = DefaultSchema['Tables']['blocks']['Row']
export type ReportRow = DefaultSchema['Tables']['reports']['Row']
export type FollowRow = DefaultSchema['Tables']['follows']['Row']
export type ListingEditRequestRow = DefaultSchema['Tables']['listing_edit_requests']['Row']
// One row from my_blocked_users() (0033) — block + joined profile display info.
export type BlockedUserRow = DefaultSchema['Functions']['my_blocked_users']['Returns'][number]

export type ListingStatus = 'active' | 'sold'
