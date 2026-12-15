
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "activity_logs": {
                  Row: {
                    "action": string,"actor_id": string | null,"created_at": string,"details": NonNullable<Json>,"entity_id": string | null,"entity_type": string,"id": number,"order_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"created_at"?: string,"details"?: NonNullable<Json>,"entity_id"?: string | null,"entity_type": string,"id"?: never,"order_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"created_at"?: string,"details"?: NonNullable<Json>,"entity_id"?: string | null,"entity_type"?: string,"id"?: never,"order_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "activity_logs_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "activity_logs_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "activity_logs_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders_queue_v"
      referencedColumns: ["id"]
    }
                  ]
                },"business_calendars": {
                  Row: {
                    "created_at": string,"id": string,"is_24x7": boolean,"is_default": boolean,"name": string,"timezone": string,"week_start": number,"work_end": string | null,"work_start": string | null,"working_days": (number)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"is_24x7"?: boolean,"is_default"?: boolean,"name": string,"timezone": string,"week_start"?: number,"work_end"?: string | null,"work_start"?: string | null,"working_days"?: (number)[]
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"is_24x7"?: boolean,"is_default"?: boolean,"name"?: string,"timezone"?: string,"week_start"?: number,"work_end"?: string | null,"work_start"?: string | null,"working_days"?: (number)[]
                  }
                  Relationships: [
                    
                  ]
                },"calendar_holidays": {
                  Row: {
                    "calendar_id": string,"holiday_date": string,"name": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "calendar_id": string,"holiday_date": string,"name"?: string | null
                  }
                  Update: {
                    "calendar_id"?: string,"holiday_date"?: string,"name"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "calendar_holidays_calendar_id_fkey"
      columns: ["calendar_id"]
isOneToOne: false
      referencedRelation: "business_calendars"
      referencedColumns: ["id"]
    }
                  ]
                },"delivery_confirmations": {
                  Row: {
                    "confirm_event_id": number | null,"confirmed_at": string,"confirmed_by": string,"id": string,"order_id": string,"reversal_reason": string | null,"reverse_event_id": number | null,"reversed_at": string | null,"reversed_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "confirm_event_id"?: number | null,"confirmed_at"?: string,"confirmed_by": string,"id"?: string,"order_id": string,"reversal_reason"?: string | null,"reverse_event_id"?: number | null,"reversed_at"?: string | null,"reversed_by"?: string | null
                  }
                  Update: {
                    "confirm_event_id"?: number | null,"confirmed_at"?: string,"confirmed_by"?: string,"id"?: string,"order_id"?: string,"reversal_reason"?: string | null,"reverse_event_id"?: number | null,"reversed_at"?: string | null,"reversed_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "delivery_confirmations_confirm_event_id_fkey"
      columns: ["confirm_event_id"]
isOneToOne: false
      referencedRelation: "order_stage_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_confirmations_confirmed_by_fkey"
      columns: ["confirmed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_confirmations_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_confirmations_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders_queue_v"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_confirmations_reverse_event_id_fkey"
      columns: ["reverse_event_id"]
isOneToOne: false
      referencedRelation: "order_stage_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_confirmations_reversed_by_fkey"
      columns: ["reversed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"departments": {
                  Row: {
                    "code": string,"created_at": string,"id": string,"is_active": boolean,"name": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"name": string,"updated_at"?: string
                  }
                  Update: {
                    "code"?: string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"name"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"import_batches": {
                  Row: {
                    "committed_at": string | null,"created_at": string,"failed_count": number,"file_format": string,"file_hash": string,"file_name": string,"id": string,"import_mode": string,"operator_id": string,"skipped_count": number,"status": string,"submitted_count": number,"success_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "committed_at"?: string | null,"created_at"?: string,"failed_count"?: number,"file_format": string,"file_hash": string,"file_name": string,"id"?: string,"import_mode"?: string,"operator_id": string,"skipped_count"?: number,"status"?: string,"submitted_count"?: number,"success_count"?: number
                  }
                  Update: {
                    "committed_at"?: string | null,"created_at"?: string,"failed_count"?: number,"file_format"?: string,"file_hash"?: string,"file_name"?: string,"id"?: string,"import_mode"?: string,"operator_id"?: string,"skipped_count"?: number,"status"?: string,"submitted_count"?: number,"success_count"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "import_batches_operator_id_fkey"
      columns: ["operator_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"import_errors": {
                  Row: {
                    "batch_id": string,"column_name": string | null,"created_at": string,"error_code": string,"id": number,"message": string,"raw_row": Json | null,"row_number": number
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id": string,"column_name"?: string | null,"created_at"?: string,"error_code": string,"id"?: never,"message": string,"raw_row"?: Json | null,"row_number": number
                  }
                  Update: {
                    "batch_id"?: string,"column_name"?: string | null,"created_at"?: string,"error_code"?: string,"id"?: never,"message"?: string,"raw_row"?: Json | null,"row_number"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "import_errors_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "import_batches"
      referencedColumns: ["id"]
    }
                  ]
                },"operational_notes": {
                  Row: {
                    "author_id": string,"body": string,"created_at": string,"department_id": string | null,"id": string,"is_internal": boolean,"order_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"body": string,"created_at"?: string,"department_id"?: string | null,"id"?: string,"is_internal"?: boolean,"order_id": string
                  }
                  Update: {
                    "author_id"?: string,"body"?: string,"created_at"?: string,"department_id"?: string | null,"id"?: string,"is_internal"?: boolean,"order_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "operational_notes_author_id_fkey"
      columns: ["author_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "operational_notes_department_id_fkey"
      columns: ["department_id"]
isOneToOne: false
      referencedRelation: "departments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "operational_notes_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "operational_notes_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders_queue_v"
      referencedColumns: ["id"]
    }
                  ]
                },"order_assignments": {
                  Row: {
                    "assigned_at": string,"assigned_by": string | null,"assigned_user_id": string | null,"department_id": string,"ended_at": string | null,"id": string,"order_id": string,"reason": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_at"?: string,"assigned_by"?: string | null,"assigned_user_id"?: string | null,"department_id": string,"ended_at"?: string | null,"id"?: string,"order_id": string,"reason"?: string | null
                  }
                  Update: {
                    "assigned_at"?: string,"assigned_by"?: string | null,"assigned_user_id"?: string | null,"department_id"?: string,"ended_at"?: string | null,"id"?: string,"order_id"?: string,"reason"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "order_assignments_assigned_by_fkey"
      columns: ["assigned_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_assignments_assigned_user_id_fkey"
      columns: ["assigned_user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_assignments_department_id_fkey"
      columns: ["department_id"]
isOneToOne: false
      referencedRelation: "departments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_assignments_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_assignments_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders_queue_v"
      referencedColumns: ["id"]
    }
                  ]
                },"order_stage_events": {
                  Row: {
                    "actor_id": string | null,"department_id": string | null,"effective_at": string,"event_type": Database["public"]['Enums']["order_event_type"],"id": number,"idempotency_key": string | null,"import_batch_id": string | null,"is_system": boolean,"new_values": Json | null,"notes": string | null,"order_id": string,"previous_values": Json | null,"reason": string | null,"recorded_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"department_id"?: string | null,"effective_at": string,"event_type": Database["public"]['Enums']["order_event_type"],"id"?: never,"idempotency_key"?: string | null,"import_batch_id"?: string | null,"is_system"?: boolean,"new_values"?: Json | null,"notes"?: string | null,"order_id": string,"previous_values"?: Json | null,"reason"?: string | null,"recorded_at"?: string
                  }
                  Update: {
                    "actor_id"?: string | null,"department_id"?: string | null,"effective_at"?: string,"event_type"?: Database["public"]['Enums']["order_event_type"],"id"?: never,"idempotency_key"?: string | null,"import_batch_id"?: string | null,"is_system"?: boolean,"new_values"?: Json | null,"notes"?: string | null,"order_id"?: string,"previous_values"?: Json | null,"reason"?: string | null,"recorded_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "order_stage_events_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_stage_events_department_id_fkey"
      columns: ["department_id"]
isOneToOne: false
      referencedRelation: "departments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_stage_events_import_batch_id_fkey"
      columns: ["import_batch_id"]
isOneToOne: false
      referencedRelation: "import_batches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_stage_events_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_stage_events_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders_queue_v"
      referencedColumns: ["id"]
    }
                  ]
                },"order_stage_snapshots": {
                  Row: {
                    "calendar_id": string | null,"calendar_snapshot": Json | null,"created_at": string,"deadline_at": string | null,"department_id": string | null,"entered_at": string,"entry_event_id": number | null,"exit_event_id": number | null,"exited_at": string | null,"id": string,"order_id": string,"outcome": string | null,"sla_setting_id": string | null,"stage": Database["public"]['Enums']["sla_stage"],"target_seconds": number | null,"warning_threshold_pct": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "calendar_id"?: string | null,"calendar_snapshot"?: Json | null,"created_at"?: string,"deadline_at"?: string | null,"department_id"?: string | null,"entered_at": string,"entry_event_id"?: number | null,"exit_event_id"?: number | null,"exited_at"?: string | null,"id"?: string,"order_id": string,"outcome"?: string | null,"sla_setting_id"?: string | null,"stage": Database["public"]['Enums']["sla_stage"],"target_seconds"?: number | null,"warning_threshold_pct"?: number | null
                  }
                  Update: {
                    "calendar_id"?: string | null,"calendar_snapshot"?: Json | null,"created_at"?: string,"deadline_at"?: string | null,"department_id"?: string | null,"entered_at"?: string,"entry_event_id"?: number | null,"exit_event_id"?: number | null,"exited_at"?: string | null,"id"?: string,"order_id"?: string,"outcome"?: string | null,"sla_setting_id"?: string | null,"stage"?: Database["public"]['Enums']["sla_stage"],"target_seconds"?: number | null,"warning_threshold_pct"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "order_stage_snapshots_calendar_id_fkey"
      columns: ["calendar_id"]
isOneToOne: false
      referencedRelation: "business_calendars"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_stage_snapshots_department_id_fkey"
      columns: ["department_id"]
isOneToOne: false
      referencedRelation: "departments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_stage_snapshots_entry_event_id_fkey"
      columns: ["entry_event_id"]
isOneToOne: false
      referencedRelation: "order_stage_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_stage_snapshots_exit_event_id_fkey"
      columns: ["exit_event_id"]
isOneToOne: false
      referencedRelation: "order_stage_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_stage_snapshots_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_stage_snapshots_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders_queue_v"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_stage_snapshots_sla_setting_id_fkey"
      columns: ["sla_setting_id"]
isOneToOne: false
      referencedRelation: "sla_settings"
      referencedColumns: ["id"]
    }
                  ]
                },"order_status_history": {
                  Row: {
                    "changed_at": string,"changed_by": string | null,"domain": string,"event_id": number | null,"id": number,"new_value": string,"old_value": string | null,"order_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "changed_at"?: string,"changed_by"?: string | null,"domain": string,"event_id"?: number | null,"id"?: never,"new_value": string,"old_value"?: string | null,"order_id": string
                  }
                  Update: {
                    "changed_at"?: string,"changed_by"?: string | null,"domain"?: string,"event_id"?: number | null,"id"?: never,"new_value"?: string,"old_value"?: string | null,"order_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "order_status_history_changed_by_fkey"
      columns: ["changed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_status_history_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "order_stage_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_status_history_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "order_status_history_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders_queue_v"
      referencedColumns: ["id"]
    }
                  ]
                },"orders": {
                  Row: {
                    "additional_information": NonNullable<Json>,"archived_at": string | null,"cancellation_reason": string | null,"cancelled_at": string | null,"completed_at": string | null,"created_at": string,"created_by": string,"currency": string | null,"customer_name": string,"customer_phone": string,"delay_reason": string | null,"delivery_confirmation_status": Database["public"]['Enums']["delivery_confirmation_status"],"delivery_status": Database["public"]['Enums']["delivery_status"],"expected_collection_at": string | null,"external_reference": string | null,"external_source": string | null,"id": string,"import_batch_id": string | null,"notes": string | null,"order_amount": number | null,"order_description": string | null,"order_number": string,"order_received_at": string,"order_status": Database["public"]['Enums']["order_status"],"payment_status": Database["public"]['Enums']["payment_status"],"registered_at": string | null,"registered_by": string | null,"responsible_department_id": string | null,"sales_representative_id": string,"submitted_at": string,"updated_at": string,"version": number,"warehouse_status": Database["public"]['Enums']["warehouse_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "additional_information"?: NonNullable<Json>,"archived_at"?: string | null,"cancellation_reason"?: string | null,"cancelled_at"?: string | null,"completed_at"?: string | null,"created_at"?: string,"created_by": string,"currency"?: string | null,"customer_name": string,"customer_phone": string,"delay_reason"?: string | null,"delivery_confirmation_status"?: Database["public"]['Enums']["delivery_confirmation_status"],"delivery_status"?: Database["public"]['Enums']["delivery_status"],"expected_collection_at"?: string | null,"external_reference"?: string | null,"external_source"?: string | null,"id"?: string,"import_batch_id"?: string | null,"notes"?: string | null,"order_amount"?: number | null,"order_description"?: string | null,"order_number"?: string,"order_received_at": string,"order_status"?: Database["public"]['Enums']["order_status"],"payment_status"?: Database["public"]['Enums']["payment_status"],"registered_at"?: string | null,"registered_by"?: string | null,"responsible_department_id"?: string | null,"sales_representative_id": string,"submitted_at"?: string,"updated_at"?: string,"version"?: number,"warehouse_status"?: Database["public"]['Enums']["warehouse_status"]
                  }
                  Update: {
                    "additional_information"?: NonNullable<Json>,"archived_at"?: string | null,"cancellation_reason"?: string | null,"cancelled_at"?: string | null,"completed_at"?: string | null,"created_at"?: string,"created_by"?: string,"currency"?: string | null,"customer_name"?: string,"customer_phone"?: string,"delay_reason"?: string | null,"delivery_confirmation_status"?: Database["public"]['Enums']["delivery_confirmation_status"],"delivery_status"?: Database["public"]['Enums']["delivery_status"],"expected_collection_at"?: string | null,"external_reference"?: string | null,"external_source"?: string | null,"id"?: string,"import_batch_id"?: string | null,"notes"?: string | null,"order_amount"?: number | null,"order_description"?: string | null,"order_number"?: string,"order_received_at"?: string,"order_status"?: Database["public"]['Enums']["order_status"],"payment_status"?: Database["public"]['Enums']["payment_status"],"registered_at"?: string | null,"registered_by"?: string | null,"responsible_department_id"?: string | null,"sales_representative_id"?: string,"submitted_at"?: string,"updated_at"?: string,"version"?: number,"warehouse_status"?: Database["public"]['Enums']["warehouse_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "orders_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_import_batch_id_fkey"
      columns: ["import_batch_id"]
isOneToOne: false
      referencedRelation: "import_batches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_registered_by_fkey"
      columns: ["registered_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_responsible_department_id_fkey"
      columns: ["responsible_department_id"]
isOneToOne: false
      referencedRelation: "departments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_sales_representative_id_fkey"
      columns: ["sales_representative_id"]
isOneToOne: false
      referencedRelation: "sales_representatives"
      referencedColumns: ["id"]
    }
                  ]
                },"payment_confirmations": {
                  Row: {
                    "confirm_event_id": number | null,"confirmed_at": string,"confirmed_by": string,"evidence_notes": string | null,"evidence_reference": string | null,"id": string,"order_id": string,"reversal_reason": string | null,"reverse_event_id": number | null,"reversed_at": string | null,"reversed_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "confirm_event_id"?: number | null,"confirmed_at"?: string,"confirmed_by": string,"evidence_notes"?: string | null,"evidence_reference"?: string | null,"id"?: string,"order_id": string,"reversal_reason"?: string | null,"reverse_event_id"?: number | null,"reversed_at"?: string | null,"reversed_by"?: string | null
                  }
                  Update: {
                    "confirm_event_id"?: number | null,"confirmed_at"?: string,"confirmed_by"?: string,"evidence_notes"?: string | null,"evidence_reference"?: string | null,"id"?: string,"order_id"?: string,"reversal_reason"?: string | null,"reverse_event_id"?: number | null,"reversed_at"?: string | null,"reversed_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "payment_confirmations_confirm_event_id_fkey"
      columns: ["confirm_event_id"]
isOneToOne: false
      referencedRelation: "order_stage_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payment_confirmations_confirmed_by_fkey"
      columns: ["confirmed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payment_confirmations_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payment_confirmations_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders_queue_v"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payment_confirmations_reverse_event_id_fkey"
      columns: ["reverse_event_id"]
isOneToOne: false
      referencedRelation: "order_stage_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payment_confirmations_reversed_by_fkey"
      columns: ["reversed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"payments": {
                  Row: {
                    "amount": number,"created_at": string,"created_by": string,"currency": string,"id": string,"method": string | null,"order_id": string,"payment_confirmation_id": string,"received_at": string | null,"reference": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"created_at"?: string,"created_by": string,"currency": string,"id"?: string,"method"?: string | null,"order_id": string,"payment_confirmation_id": string,"received_at"?: string | null,"reference"?: string | null
                  }
                  Update: {
                    "amount"?: number,"created_at"?: string,"created_by"?: string,"currency"?: string,"id"?: string,"method"?: string | null,"order_id"?: string,"payment_confirmation_id"?: string,"received_at"?: string | null,"reference"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "payments_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payments_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payments_order_id_fkey"
      columns: ["order_id"]
isOneToOne: false
      referencedRelation: "orders_queue_v"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "payments_payment_confirmation_id_fkey"
      columns: ["payment_confirmation_id"]
isOneToOne: false
      referencedRelation: "payment_confirmations"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"department_id": string | null,"full_name": string,"id": string,"is_active": boolean,"role": Database["public"]['Enums']["app_role"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"department_id"?: string | null,"full_name": string,"id": string,"is_active"?: boolean,"role": Database["public"]['Enums']["app_role"],"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"department_id"?: string | null,"full_name"?: string,"id"?: string,"is_active"?: boolean,"role"?: Database["public"]['Enums']["app_role"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "profiles_department_id_fkey"
      columns: ["department_id"]
isOneToOne: false
      referencedRelation: "departments"
      referencedColumns: ["id"]
    }
                  ]
                },"sales_representatives": {
                  Row: {
                    "created_at": string,"id": string,"is_active": boolean,"name": string,"profile_id": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"is_active"?: boolean,"name": string,"profile_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"is_active"?: boolean,"name"?: string,"profile_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sales_representatives_profile_id_fkey"
      columns: ["profile_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"sla_settings": {
                  Row: {
                    "calendar_id": string | null,"created_at": string,"created_by": string | null,"department_id": string,"effective_from": string,"effective_to": string | null,"id": string,"is_active": boolean,"order_type": string,"responsible_department_id": string,"stage": Database["public"]['Enums']["sla_stage"],"target_duration": number,"unit": Database["public"]['Enums']["sla_unit"],"warning_threshold_pct": number
                  }
                  ComputedFields: never
                  Insert: {
                    "calendar_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"department_id": string,"effective_from": string,"effective_to"?: string | null,"id"?: string,"is_active"?: boolean,"order_type"?: string,"responsible_department_id": string,"stage": Database["public"]['Enums']["sla_stage"],"target_duration": number,"unit": Database["public"]['Enums']["sla_unit"],"warning_threshold_pct"?: number
                  }
                  Update: {
                    "calendar_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"department_id"?: string,"effective_from"?: string,"effective_to"?: string | null,"id"?: string,"is_active"?: boolean,"order_type"?: string,"responsible_department_id"?: string,"stage"?: Database["public"]['Enums']["sla_stage"],"target_duration"?: number,"unit"?: Database["public"]['Enums']["sla_unit"],"warning_threshold_pct"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "sla_settings_calendar_id_fkey"
      columns: ["calendar_id"]
isOneToOne: false
      referencedRelation: "business_calendars"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sla_settings_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sla_settings_department_id_fkey"
      columns: ["department_id"]
isOneToOne: false
      referencedRelation: "departments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sla_settings_responsible_department_id_fkey"
      columns: ["responsible_department_id"]
isOneToOne: false
      referencedRelation: "departments"
      referencedColumns: ["id"]
    }
                  ]
                },"sla_settings_history": {
                  Row: {
                    "action": string,"changed_at": string,"changed_by": string | null,"id": number,"new_values": Json | null,"old_values": Json | null,"reason": string | null,"sla_setting_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"changed_at"?: string,"changed_by"?: string | null,"id"?: never,"new_values"?: Json | null,"old_values"?: Json | null,"reason"?: string | null,"sla_setting_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"changed_at"?: string,"changed_by"?: string | null,"id"?: never,"new_values"?: Json | null,"old_values"?: Json | null,"reason"?: string | null,"sla_setting_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "sla_settings_history_changed_by_fkey"
      columns: ["changed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sla_settings_history_sla_setting_id_fkey"
      columns: ["sla_setting_id"]
isOneToOne: false
      referencedRelation: "sla_settings"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "orders_queue_v": {
                  Row: {
                    "customer_name": string,"delay_reason": string | null,"delivery_confirmation_status": Database["public"]['Enums']["delivery_confirmation_status"],"delivery_status": Database["public"]['Enums']["delivery_status"],"expected_collection_at": string | null,"id": string,"is_open": boolean | null,"order_number": string,"order_received_at": string,"order_status": Database["public"]['Enums']["order_status"],"payment_status": Database["public"]['Enums']["payment_status"],"q_new": boolean | null,"q_past_expected_collection": boolean | null,"q_pending_delivery_confirmation": boolean | null,"q_pending_payment": boolean | null,"q_pending_preparation": boolean | null,"q_preparing": boolean | null,"q_ready": boolean | null,"responsible_department_id": string | null,"sales_representative_id": string,"updated_at": string,"warehouse_status": Database["public"]['Enums']["warehouse_status"]
                  }
                  ComputedFields: never
                  Insert: {
                           "customer_name"?: string | null,"delay_reason"?: string | null,"delivery_confirmation_status"?: Database["public"]['Enums']["delivery_confirmation_status"] | null,"delivery_status"?: Database["public"]['Enums']["delivery_status"] | null,"expected_collection_at"?: string | null,"id"?: string | null,"is_open"?: never,"order_number"?: string | null,"order_received_at"?: string | null,"order_status"?: Database["public"]['Enums']["order_status"] | null,"payment_status"?: Database["public"]['Enums']["payment_status"] | null,"q_new"?: never,"q_past_expected_collection"?: never,"q_pending_delivery_confirmation"?: never,"q_pending_payment"?: never,"q_pending_preparation"?: never,"q_preparing"?: never,"q_ready"?: never,"responsible_department_id"?: string | null,"sales_representative_id"?: string | null,"updated_at"?: string | null,"warehouse_status"?: Database["public"]['Enums']["warehouse_status"] | null
                         }
                        Update: {
                           "customer_name"?: string | null,"delay_reason"?: string | null,"delivery_confirmation_status"?: Database["public"]['Enums']["delivery_confirmation_status"] | null,"delivery_status"?: Database["public"]['Enums']["delivery_status"] | null,"expected_collection_at"?: string | null,"id"?: string | null,"is_open"?: never,"order_number"?: string | null,"order_received_at"?: string | null,"order_status"?: Database["public"]['Enums']["order_status"] | null,"payment_status"?: Database["public"]['Enums']["payment_status"] | null,"q_new"?: never,"q_past_expected_collection"?: never,"q_pending_delivery_confirmation"?: never,"q_pending_payment"?: never,"q_pending_preparation"?: never,"q_preparing"?: never,"q_ready"?: never,"responsible_department_id"?: string | null,"sales_representative_id"?: string | null,"updated_at"?: string | null,"warehouse_status"?: Database["public"]['Enums']["warehouse_status"] | null
                         }
                        Relationships: [
                    {
      foreignKeyName: "orders_responsible_department_id_fkey"
      columns: ["responsible_department_id"]
isOneToOne: false
      referencedRelation: "departments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "orders_sales_representative_id_fkey"
      columns: ["sales_representative_id"]
isOneToOne: false
      referencedRelation: "sales_representatives"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            [_ in never]: never
          }
          Enums: {
            "app_role": "administrator"|"sales_operations"|"sales"|"warehouse"|"finance","delivery_confirmation_status": "Pending Confirmation"|"Confirmed","delivery_status": "Not Delivered"|"Delivered","order_event_type": "order_submitted"|"order_registered"|"warehouse_received"|"preparation_started"|"preparation_completed"|"ready_for_collection"|"customer_handover"|"delivery_recorded"|"delivery_verified"|"delivery_verification_reversed"|"payment_confirmed"|"payment_reversed"|"order_completed"|"order_reopened"|"order_cancelled"|"department_reassigned"|"representative_reassigned"|"correction_applied"|"delay_reason_set"|"note_added"|"sla_version_bound"|"order_imported","order_status": "New"|"Pending Preparation"|"Preparing"|"Ready for Collection"|"Delivered"|"Completed"|"Cancelled","payment_status": "Pending"|"Confirmed","sla_stage": "registration"|"preparation_start"|"preparation_completion"|"ready_to_delivery"|"delivery_to_verification"|"delivery_to_payment","sla_unit": "minutes"|"hours"|"days","warehouse_status": "Pending Preparation"|"Preparing"|"Ready for Collection"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "app_role": ["administrator", "sales_operations", "sales", "warehouse", "finance"],"delivery_confirmation_status": ["Pending Confirmation", "Confirmed"],"delivery_status": ["Not Delivered", "Delivered"],"order_event_type": ["order_submitted", "order_registered", "warehouse_received", "preparation_started", "preparation_completed", "ready_for_collection", "customer_handover", "delivery_recorded", "delivery_verified", "delivery_verification_reversed", "payment_confirmed", "payment_reversed", "order_completed", "order_reopened", "order_cancelled", "department_reassigned", "representative_reassigned", "correction_applied", "delay_reason_set", "note_added", "sla_version_bound", "order_imported"],"order_status": ["New", "Pending Preparation", "Preparing", "Ready for Collection", "Delivered", "Completed", "Cancelled"],"payment_status": ["Pending", "Confirmed"],"sla_stage": ["registration", "preparation_start", "preparation_completion", "ready_to_delivery", "delivery_to_verification", "delivery_to_payment"],"sla_unit": ["minutes", "hours", "days"],"warehouse_status": ["Pending Preparation", "Preparing", "Ready for Collection"]
          }
        }
} as const
