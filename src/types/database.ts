
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "answer_key_corrections": {
                  Row: {
                    "action": string,"after_data": Json | null,"before_data": Json | null,"changed_count": number,"corrected_by": string | null,"created_at": string,"examination_id": string,"id": string,"question_id": string | null,"reason": string | null,"regraded_count": number,"total_after": number | null,"total_before": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"after_data"?: Json | null,"before_data"?: Json | null,"changed_count"?: number,"corrected_by"?: string | null,"created_at"?: string,"examination_id": string,"id"?: string,"question_id"?: string | null,"reason"?: string | null,"regraded_count"?: number,"total_after"?: number | null,"total_before"?: number | null
                  }
                  Update: {
                    "action"?: string,"after_data"?: Json | null,"before_data"?: Json | null,"changed_count"?: number,"corrected_by"?: string | null,"created_at"?: string,"examination_id"?: string,"id"?: string,"question_id"?: string | null,"reason"?: string | null,"regraded_count"?: number,"total_after"?: number | null,"total_before"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "answer_key_corrections_examination_id_fkey"
      columns: ["examination_id"]
isOneToOne: false
      referencedRelation: "examinations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "answer_key_corrections_question_id_fkey"
      columns: ["question_id"]
isOneToOne: false
      referencedRelation: "examination_questions"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_logs": {
                  Row: {
                    "action": string,"actor_id": string | null,"created_at": string,"id": number,"ip_address": unknown,"new_data": Json | null,"old_data": Json | null,"record_id": string | null,"table_name": string | null,"user_agent": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"created_at"?: string,"id"?: never,"ip_address"?: unknown,"new_data"?: Json | null,"old_data"?: Json | null,"record_id"?: string | null,"table_name"?: string | null,"user_agent"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"created_at"?: string,"id"?: never,"ip_address"?: unknown,"new_data"?: Json | null,"old_data"?: Json | null,"record_id"?: string | null,"table_name"?: string | null,"user_agent"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"course_enrollments": {
                  Row: {
                    "course_id": string,"created_at": string,"enrolled_by": string | null,"id": string,"section": string | null,"status": Database["public"]['Enums']["enrollment_status"],"student_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "course_id": string,"created_at"?: string,"enrolled_by"?: string | null,"id"?: string,"section"?: string | null,"status"?: Database["public"]['Enums']["enrollment_status"],"student_id": string,"updated_at"?: string
                  }
                  Update: {
                    "course_id"?: string,"created_at"?: string,"enrolled_by"?: string | null,"id"?: string,"section"?: string | null,"status"?: Database["public"]['Enums']["enrollment_status"],"student_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "course_enrollments_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "course_enrollments_enrolled_by_fkey"
      columns: ["enrolled_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "course_enrollments_student_id_fkey"
      columns: ["student_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"course_teachers": {
                  Row: {
                    "assigned_by": string | null,"course_id": string,"created_at": string,"role": Database["public"]['Enums']["course_teacher_role"],"teacher_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_by"?: string | null,"course_id": string,"created_at"?: string,"role"?: Database["public"]['Enums']["course_teacher_role"],"teacher_id": string
                  }
                  Update: {
                    "assigned_by"?: string | null,"course_id"?: string,"created_at"?: string,"role"?: Database["public"]['Enums']["course_teacher_role"],"teacher_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "course_teachers_assigned_by_fkey"
      columns: ["assigned_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "course_teachers_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "course_teachers_teacher_id_fkey"
      columns: ["teacher_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"courses": {
                  Row: {
                    "academic_year": number,"code": string,"created_at": string,"created_by": string | null,"description": string | null,"id": string,"is_active": boolean,"name": string,"semester": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "academic_year": number,"code": string,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"id"?: string,"is_active"?: boolean,"name": string,"semester": number,"updated_at"?: string
                  }
                  Update: {
                    "academic_year"?: number,"code"?: string,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"id"?: string,"is_active"?: boolean,"name"?: string,"semester"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "courses_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"exam_activity_logs": {
                  Row: {
                    "client_event_at": string | null,"details": NonNullable<Json>,"event_type": Database["public"]['Enums']["activity_event_type"],"examination_id": string,"id": number,"occurred_at": string,"question_id": string | null,"session_id": string,"severity": Database["public"]['Enums']["activity_severity"],"student_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_event_at"?: string | null,"details"?: NonNullable<Json>,"event_type": Database["public"]['Enums']["activity_event_type"],"examination_id": string,"id"?: never,"occurred_at"?: string,"question_id"?: string | null,"session_id": string,"severity"?: Database["public"]['Enums']["activity_severity"],"student_id": string
                  }
                  Update: {
                    "client_event_at"?: string | null,"details"?: NonNullable<Json>,"event_type"?: Database["public"]['Enums']["activity_event_type"],"examination_id"?: string,"id"?: never,"occurred_at"?: string,"question_id"?: string | null,"session_id"?: string,"severity"?: Database["public"]['Enums']["activity_severity"],"student_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "exam_activity_logs_examination_id_fkey"
      columns: ["examination_id"]
isOneToOne: false
      referencedRelation: "examinations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "exam_activity_logs_question_id_fkey"
      columns: ["question_id"]
isOneToOne: false
      referencedRelation: "examination_questions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "exam_activity_logs_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "examination_sessions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "exam_activity_logs_student_id_fkey"
      columns: ["student_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"examination_languages": {
                  Row: {
                    "examination_id": string,"language_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "examination_id": string,"language_key": string
                  }
                  Update: {
                    "examination_id"?: string,"language_key"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "examination_languages_examination_id_fkey"
      columns: ["examination_id"]
isOneToOne: false
      referencedRelation: "examinations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "examination_languages_language_key_fkey"
      columns: ["language_key"]
isOneToOne: false
      referencedRelation: "programming_languages"
      referencedColumns: ["key"]
    }
                  ]
                },"examination_question_groups": {
                  Row: {
                    "created_at": string,"draw_count": number,"examination_id": string,"id": string,"label": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"draw_count": number,"examination_id": string,"id"?: string,"label"?: string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"draw_count"?: number,"examination_id"?: string,"id"?: string,"label"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "examination_question_groups_examination_id_fkey"
      columns: ["examination_id"]
isOneToOne: false
      referencedRelation: "examinations"
      referencedColumns: ["id"]
    }
                  ]
                },"examination_questions": {
                  Row: {
                    "bank_item_id": string | null,"comparison_mode": Database["public"]['Enums']["output_comparison"],"content": NonNullable<Json>,"created_at": string,"description": string,"difficulty": string | null,"draw_group_id": string | null,"examination_id": string,"full_credit": boolean,"id": string,"max_score": number,"memory_limit_kb": number,"position": number,"question_type": Database["public"]['Enums']["question_type"],"scoring_mode": Database["public"]['Enums']["scoring_mode"],"starter_code": NonNullable<Json>,"time_limit_ms": number,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bank_item_id"?: string | null,"comparison_mode"?: Database["public"]['Enums']["output_comparison"],"content"?: NonNullable<Json>,"created_at"?: string,"description"?: string,"difficulty"?: string | null,"draw_group_id"?: string | null,"examination_id": string,"full_credit"?: boolean,"id"?: string,"max_score"?: number,"memory_limit_kb"?: number,"position": number,"question_type"?: Database["public"]['Enums']["question_type"],"scoring_mode"?: Database["public"]['Enums']["scoring_mode"],"starter_code"?: NonNullable<Json>,"time_limit_ms"?: number,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "bank_item_id"?: string | null,"comparison_mode"?: Database["public"]['Enums']["output_comparison"],"content"?: NonNullable<Json>,"created_at"?: string,"description"?: string,"difficulty"?: string | null,"draw_group_id"?: string | null,"examination_id"?: string,"full_credit"?: boolean,"id"?: string,"max_score"?: number,"memory_limit_kb"?: number,"position"?: number,"question_type"?: Database["public"]['Enums']["question_type"],"scoring_mode"?: Database["public"]['Enums']["scoring_mode"],"starter_code"?: NonNullable<Json>,"time_limit_ms"?: number,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "examination_questions_draw_group_id_fkey"
      columns: ["draw_group_id"]
isOneToOne: false
      referencedRelation: "examination_question_groups"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "examination_questions_examination_id_fkey"
      columns: ["examination_id"]
isOneToOne: false
      referencedRelation: "examinations"
      referencedColumns: ["id"]
    }
                  ]
                },"examination_seb_grants": {
                  Row: {
                    "examination_id": string,"last_verified_at": string,"student_id": string,"verified_until": string
                  }
                  ComputedFields: never
                  Insert: {
                    "examination_id": string,"last_verified_at"?: string,"student_id": string,"verified_until": string
                  }
                  Update: {
                    "examination_id"?: string,"last_verified_at"?: string,"student_id"?: string,"verified_until"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "examination_seb_grants_examination_id_fkey"
      columns: ["examination_id"]
isOneToOne: false
      referencedRelation: "examinations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "examination_seb_grants_student_id_fkey"
      columns: ["student_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"examination_seb_settings": {
                  Row: {
                    "browser_exam_keys": (string)[],"config_key_hashes": (string)[],"created_at": string,"examination_id": string,"quit_password": string | null,"quit_url": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "browser_exam_keys"?: (string)[],"config_key_hashes"?: (string)[],"created_at"?: string,"examination_id": string,"quit_password"?: string | null,"quit_url"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "browser_exam_keys"?: (string)[],"config_key_hashes"?: (string)[],"created_at"?: string,"examination_id"?: string,"quit_password"?: string | null,"quit_url"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "examination_seb_settings_examination_id_fkey"
      columns: ["examination_id"]
isOneToOne: true
      referencedRelation: "examinations"
      referencedColumns: ["id"]
    }
                  ]
                },"examination_session_questions": {
                  Row: {
                    "position": number,"question_id": string,"session_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "position": number,"question_id": string,"session_id": string
                  }
                  Update: {
                    "position"?: number,"question_id"?: string,"session_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "examination_session_questions_question_id_fkey"
      columns: ["question_id"]
isOneToOne: false
      referencedRelation: "examination_questions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "examination_session_questions_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "examination_sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"examination_sessions": {
                  Row: {
                    "created_at": string,"deadline_at": string,"examination_id": string,"extra_seconds": number,"id": string,"ip_address": unknown,"last_heartbeat_at": string | null,"pending_extra_minutes": number,"pending_resume_by": string | null,"review_status": Database["public"]['Enums']["review_status"],"seb_verified": boolean,"started_at": string,"status": Database["public"]['Enums']["session_status"],"student_id": string,"submitted_at": string | null,"updated_at": string,"user_agent": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"deadline_at": string,"examination_id": string,"extra_seconds"?: number,"id"?: string,"ip_address"?: unknown,"last_heartbeat_at"?: string | null,"pending_extra_minutes"?: number,"pending_resume_by"?: string | null,"review_status"?: Database["public"]['Enums']["review_status"],"seb_verified"?: boolean,"started_at"?: string,"status"?: Database["public"]['Enums']["session_status"],"student_id": string,"submitted_at"?: string | null,"updated_at"?: string,"user_agent"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"deadline_at"?: string,"examination_id"?: string,"extra_seconds"?: number,"id"?: string,"ip_address"?: unknown,"last_heartbeat_at"?: string | null,"pending_extra_minutes"?: number,"pending_resume_by"?: string | null,"review_status"?: Database["public"]['Enums']["review_status"],"seb_verified"?: boolean,"started_at"?: string,"status"?: Database["public"]['Enums']["session_status"],"student_id"?: string,"submitted_at"?: string | null,"updated_at"?: string,"user_agent"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "examination_sessions_examination_id_fkey"
      columns: ["examination_id"]
isOneToOne: false
      referencedRelation: "examinations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "examination_sessions_student_id_fkey"
      columns: ["student_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"examinations": {
                  Row: {
                    "allow_copy_paste": boolean,"allow_leave_page": boolean,"allow_right_click": boolean,"course_id": string,"created_at": string,"created_by": string | null,"description": string | null,"duration_minutes": number | null,"end_at": string,"id": string,"instructions": string | null,"max_fullscreen_exits": number,"max_tab_switch_warnings": number,"published_at": string | null,"question_order": string,"require_fullscreen": boolean,"require_seb": boolean,"sections": string[] | null,"show_feedback_to_students": boolean,"show_scores_to_students": boolean,"show_warnings": boolean,"start_at": string,"status": Database["public"]['Enums']["exam_status"],"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "allow_copy_paste"?: boolean,"allow_leave_page"?: boolean,"allow_right_click"?: boolean,"course_id": string,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"duration_minutes"?: number | null,"end_at": string,"id"?: string,"instructions"?: string | null,"max_fullscreen_exits"?: number,"max_tab_switch_warnings"?: number,"published_at"?: string | null,"question_order"?: string,"require_fullscreen"?: boolean,"require_seb"?: boolean,"sections"?: string[] | null,"show_feedback_to_students"?: boolean,"show_scores_to_students"?: boolean,"show_warnings"?: boolean,"start_at": string,"status"?: Database["public"]['Enums']["exam_status"],"title": string,"updated_at"?: string
                  }
                  Update: {
                    "allow_copy_paste"?: boolean,"allow_leave_page"?: boolean,"allow_right_click"?: boolean,"course_id"?: string,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"duration_minutes"?: number | null,"end_at"?: string,"id"?: string,"instructions"?: string | null,"max_fullscreen_exits"?: number,"max_tab_switch_warnings"?: number,"published_at"?: string | null,"question_order"?: string,"require_fullscreen"?: boolean,"require_seb"?: boolean,"sections"?: string[] | null,"show_feedback_to_students"?: boolean,"show_scores_to_students"?: boolean,"show_warnings"?: boolean,"start_at"?: string,"status"?: Database["public"]['Enums']["exam_status"],"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "examinations_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "examinations_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"grading_results": {
                  Row: {
                    "compile_output": string | null,"created_at": string,"id": string,"judge0_status_id": number | null,"judge0_token": string | null,"memory_kb": number | null,"points_awarded": number,"stderr": string | null,"stdout": string | null,"submission_id": string,"test_case_id": string | null,"test_case_was_hidden": boolean,"time_ms": number | null,"verdict": Database["public"]['Enums']["grading_verdict"]
                  }
                  ComputedFields: never
                  Insert: {
                    "compile_output"?: string | null,"created_at"?: string,"id"?: string,"judge0_status_id"?: number | null,"judge0_token"?: string | null,"memory_kb"?: number | null,"points_awarded"?: number,"stderr"?: string | null,"stdout"?: string | null,"submission_id": string,"test_case_id"?: string | null,"test_case_was_hidden": boolean,"time_ms"?: number | null,"verdict": Database["public"]['Enums']["grading_verdict"]
                  }
                  Update: {
                    "compile_output"?: string | null,"created_at"?: string,"id"?: string,"judge0_status_id"?: number | null,"judge0_token"?: string | null,"memory_kb"?: number | null,"points_awarded"?: number,"stderr"?: string | null,"stdout"?: string | null,"submission_id"?: string,"test_case_id"?: string | null,"test_case_was_hidden"?: boolean,"time_ms"?: number | null,"verdict"?: Database["public"]['Enums']["grading_verdict"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "grading_results_submission_id_fkey"
      columns: ["submission_id"]
isOneToOne: false
      referencedRelation: "submissions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "grading_results_test_case_id_fkey"
      columns: ["test_case_id"]
isOneToOne: false
      referencedRelation: "test_cases"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"email": string | null,"full_name": string,"full_name_en": string,"id": string,"is_active": boolean,"must_change_password": boolean,"preferred_locale": string,"role": Database["public"]['Enums']["app_role"],"staff_id": string | null,"student_id": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"email"?: string | null,"full_name"?: string,"full_name_en"?: string,"id": string,"is_active"?: boolean,"must_change_password"?: boolean,"preferred_locale"?: string,"role"?: Database["public"]['Enums']["app_role"],"staff_id"?: string | null,"student_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"email"?: string | null,"full_name"?: string,"full_name_en"?: string,"id"?: string,"is_active"?: boolean,"must_change_password"?: boolean,"preferred_locale"?: string,"role"?: Database["public"]['Enums']["app_role"],"staff_id"?: string | null,"student_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"programming_languages": {
                  Row: {
                    "created_at": string,"default_template": string,"file_extension": string,"is_enabled": boolean,"judge0_language_id": number,"key": string,"monaco_language": string,"name": string,"sort_order": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"default_template"?: string,"file_extension": string,"is_enabled"?: boolean,"judge0_language_id": number,"key": string,"monaco_language": string,"name": string,"sort_order"?: number,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"default_template"?: string,"file_extension"?: string,"is_enabled"?: boolean,"judge0_language_id"?: number,"key"?: string,"monaco_language"?: string,"name"?: string,"sort_order"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"question_answer_keys": {
                  Row: {
                    "answer_key": NonNullable<Json>,"created_at": string,"id": string,"question_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answer_key": NonNullable<Json>,"created_at"?: string,"id"?: string,"question_id": string,"updated_at"?: string
                  }
                  Update: {
                    "answer_key"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"question_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "question_answer_keys_question_id_fkey"
      columns: ["question_id"]
isOneToOne: true
      referencedRelation: "examination_questions"
      referencedColumns: ["id"]
    }
                  ]
                },"question_bank_categories": {
                  Row: {
                    "course_id": string | null,"created_at": string,"id": string,"name": string,"owner_id": string,"parent_id": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "course_id"?: string | null,"created_at"?: string,"id"?: string,"name": string,"owner_id": string,"parent_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "course_id"?: string | null,"created_at"?: string,"id"?: string,"name"?: string,"owner_id"?: string,"parent_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "question_bank_categories_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "question_bank_categories_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "question_bank_categories_parent_id_fkey"
      columns: ["parent_id"]
isOneToOne: false
      referencedRelation: "question_bank_categories"
      referencedColumns: ["id"]
    }
                  ]
                },"question_bank_items": {
                  Row: {
                    "answer_key": Json | null,"category_id": string,"comparison_mode": Database["public"]['Enums']["output_comparison"],"content": NonNullable<Json>,"created_at": string,"created_by": string | null,"description": string,"difficulty": string | null,"id": string,"max_score": number,"memory_limit_kb": number,"question_type": Database["public"]['Enums']["question_type"],"scoring_mode": Database["public"]['Enums']["scoring_mode"],"source": string,"starter_code": NonNullable<Json>,"tags": (string)[],"test_cases": NonNullable<Json>,"time_limit_ms": number,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answer_key"?: Json | null,"category_id": string,"comparison_mode"?: Database["public"]['Enums']["output_comparison"],"content"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"description"?: string,"difficulty"?: string | null,"id"?: string,"max_score"?: number,"memory_limit_kb"?: number,"question_type": Database["public"]['Enums']["question_type"],"scoring_mode"?: Database["public"]['Enums']["scoring_mode"],"source"?: string,"starter_code"?: NonNullable<Json>,"tags"?: (string)[],"test_cases"?: NonNullable<Json>,"time_limit_ms"?: number,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "answer_key"?: Json | null,"category_id"?: string,"comparison_mode"?: Database["public"]['Enums']["output_comparison"],"content"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"description"?: string,"difficulty"?: string | null,"id"?: string,"max_score"?: number,"memory_limit_kb"?: number,"question_type"?: Database["public"]['Enums']["question_type"],"scoring_mode"?: Database["public"]['Enums']["scoring_mode"],"source"?: string,"starter_code"?: NonNullable<Json>,"tags"?: (string)[],"test_cases"?: NonNullable<Json>,"time_limit_ms"?: number,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "question_bank_items_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "question_bank_categories"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "question_bank_items_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"session_time_extensions": {
                  Row: {
                    "created_at": string,"examination_id": string,"granted_by": string | null,"id": string,"minutes": number,"new_closes_at": string | null,"previous_closes_at": string,"previous_status": Database["public"]['Enums']["session_status"],"reason": string | null,"reopened": boolean,"resume_by": string | null,"session_id": string,"student_id": string,"waits_for_student": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"examination_id": string,"granted_by"?: string | null,"id"?: string,"minutes": number,"new_closes_at"?: string | null,"previous_closes_at": string,"previous_status": Database["public"]['Enums']["session_status"],"reason"?: string | null,"reopened"?: boolean,"resume_by"?: string | null,"session_id": string,"student_id": string,"waits_for_student"?: boolean
                  }
                  Update: {
                    "created_at"?: string,"examination_id"?: string,"granted_by"?: string | null,"id"?: string,"minutes"?: number,"new_closes_at"?: string | null,"previous_closes_at"?: string,"previous_status"?: Database["public"]['Enums']["session_status"],"reason"?: string | null,"reopened"?: boolean,"resume_by"?: string | null,"session_id"?: string,"student_id"?: string,"waits_for_student"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "session_time_extensions_examination_id_fkey"
      columns: ["examination_id"]
isOneToOne: false
      referencedRelation: "examinations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "session_time_extensions_granted_by_fkey"
      columns: ["granted_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "session_time_extensions_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "examination_sessions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "session_time_extensions_student_id_fkey"
      columns: ["student_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"student_answers": {
                  Row: {
                    "answer": Json | null,"created_at": string,"id": string,"language_key": string | null,"question_id": string,"revision": number,"saved_at": string,"session_id": string,"source_code": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answer"?: Json | null,"created_at"?: string,"id"?: string,"language_key"?: string | null,"question_id": string,"revision"?: number,"saved_at"?: string,"session_id": string,"source_code"?: string,"updated_at"?: string
                  }
                  Update: {
                    "answer"?: Json | null,"created_at"?: string,"id"?: string,"language_key"?: string | null,"question_id"?: string,"revision"?: number,"saved_at"?: string,"session_id"?: string,"source_code"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "student_answers_language_key_fkey"
      columns: ["language_key"]
isOneToOne: false
      referencedRelation: "programming_languages"
      referencedColumns: ["key"]
    },{
      foreignKeyName: "student_answers_question_id_fkey"
      columns: ["question_id"]
isOneToOne: false
      referencedRelation: "examination_questions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "student_answers_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "examination_sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"submissions": {
                  Row: {
                    "answer": Json | null,"auto_score": number | null,"created_at": string,"failed_count": number,"final_score": number | null,"graded_at": string | null,"id": string,"is_final": boolean,"is_full_credit_placeholder": boolean,"language_key": string | null,"logic_feedback": Json | null,"manual_score": number | null,"max_score": number,"passed_count": number,"question_id": string,"review_note": string | null,"review_status": Database["public"]['Enums']["review_status"],"reviewed_at": string | null,"reviewed_by": string | null,"session_id": string,"source_code": string,"status": Database["public"]['Enums']["submission_status"],"submitted_at": string,"total_count": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answer"?: Json | null,"auto_score"?: number | null,"created_at"?: string,"failed_count"?: number,"final_score"?: never,"graded_at"?: string | null,"id"?: string,"is_final"?: boolean,"is_full_credit_placeholder"?: boolean,"language_key"?: string | null,"logic_feedback"?: Json | null,"manual_score"?: number | null,"max_score": number,"passed_count"?: number,"question_id": string,"review_note"?: string | null,"review_status"?: Database["public"]['Enums']["review_status"],"reviewed_at"?: string | null,"reviewed_by"?: string | null,"session_id": string,"source_code": string,"status"?: Database["public"]['Enums']["submission_status"],"submitted_at"?: string,"total_count"?: number,"updated_at"?: string
                  }
                  Update: {
                    "answer"?: Json | null,"auto_score"?: number | null,"created_at"?: string,"failed_count"?: number,"final_score"?: never,"graded_at"?: string | null,"id"?: string,"is_final"?: boolean,"is_full_credit_placeholder"?: boolean,"language_key"?: string | null,"logic_feedback"?: Json | null,"manual_score"?: number | null,"max_score"?: number,"passed_count"?: number,"question_id"?: string,"review_note"?: string | null,"review_status"?: Database["public"]['Enums']["review_status"],"reviewed_at"?: string | null,"reviewed_by"?: string | null,"session_id"?: string,"source_code"?: string,"status"?: Database["public"]['Enums']["submission_status"],"submitted_at"?: string,"total_count"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "submissions_language_key_fkey"
      columns: ["language_key"]
isOneToOne: false
      referencedRelation: "programming_languages"
      referencedColumns: ["key"]
    },{
      foreignKeyName: "submissions_question_id_fkey"
      columns: ["question_id"]
isOneToOne: false
      referencedRelation: "examination_questions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "submissions_reviewed_by_fkey"
      columns: ["reviewed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "submissions_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "examination_sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"system_settings": {
                  Row: {
                    "created_at": string,"description": string | null,"key": string,"updated_at": string,"updated_by": string | null,"value": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"description"?: string | null,"key": string,"updated_at"?: string,"updated_by"?: string | null,"value": NonNullable<Json>
                  }
                  Update: {
                    "created_at"?: string,"description"?: string | null,"key"?: string,"updated_at"?: string,"updated_by"?: string | null,"value"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "system_settings_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"test_cases": {
                  Row: {
                    "created_at": string,"expected_output": string,"id": string,"input": string,"is_hidden": boolean,"note": string | null,"position": number,"question_id": string,"updated_at": string,"weight": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"expected_output": string,"id"?: string,"input"?: string,"is_hidden"?: boolean,"note"?: string | null,"position": number,"question_id": string,"updated_at"?: string,"weight"?: number
                  }
                  Update: {
                    "created_at"?: string,"expected_output"?: string,"id"?: string,"input"?: string,"is_hidden"?: boolean,"note"?: string | null,"position"?: number,"question_id"?: string,"updated_at"?: string,"weight"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "test_cases_question_id_fkey"
      columns: ["question_id"]
isOneToOne: false
      referencedRelation: "examination_questions"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "add_bank_group_to_exam":
{ Args: { "p_category_ids": (string)[],"p_difficulty"?: string,"p_draw_count": number,"p_examination_id": string,"p_label"?: string,"p_tag"?: string,"p_types"?: (Database["public"]['Enums']["question_type"])[] }; Returns: string
                           },
"admin_update_user":
{ Args: { "p_full_name": string,"p_is_active": boolean,"p_role": Database["public"]['Enums']["app_role"],"p_staff_id"?: string,"p_student_id"?: string,"p_user_id": string }; Returns: {
              "created_at": string,
"email": string | null,
"full_name": string,
"full_name_en": string,
"id": string,
"is_active": boolean,
"must_change_password": boolean,
"preferred_locale": string,
"role": Database["public"]['Enums']["app_role"],
"staff_id": string | null,
"student_id": string | null,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "profiles"
        isOneToOne: true
        isSetofReturn: false
      } },
"answer_key_correction_history":
{ Args: { "p_examination_id": string,"p_question_id"?: string }; Returns: {
              "action": string,"after_data": Json,"before_data": Json,"changed_count": number,"corrected_by": string,"corrected_by_name": string,"created_at": string,"id": string,"question_id": string,"question_title": string,"reason": string,"regraded_count": number,"total_after": number,"total_before": number
            }[]
                           },
"check_rate_limit":
{ Args: { "p_key": string,"p_limit": number,"p_window_seconds": number }; Returns: boolean
                           },
"claim_reopened_time":
{ Args: { "p_session_id": string }; Returns: boolean
                           },
"copy_bank_items_to_exam":
{ Args: { "p_examination_id": string,"p_item_ids": (string)[] }; Returns: number
                           },
"correct_answer_key":
{ Args: { "p_answer_key": Json,"p_question_id": string,"p_reason"?: string }; Returns: Json
                           },
"correct_test_case":
{ Args: { "p_delete"?: boolean,"p_expected_output": string,"p_reason"?: string,"p_test_case_id": string,"p_weight": number }; Returns: Json
                           },
"draw_bank_items_to_exam":
{ Args: { "p_category_ids": (string)[],"p_count": number,"p_difficulty"?: string,"p_examination_id": string,"p_tag"?: string,"p_types"?: (Database["public"]['Enums']["question_type"])[] }; Returns: number
                           },
"course_section_counts":
{ Args: { "p_course_id"?: string }; Returns: {
              "active": number,"course_id": string,"section": string,"total": number
            }[]
                           },
"course_student_usage":
{ Args: { "p_course_id": string }; Returns: {
              "elsewhere": boolean,"enrollment_id": string,"has_work": boolean,"in_exam": boolean
            }[]
                           },
"delete_course_students":
{ Args: { "p_confirm_code": string,"p_course_id": string,"p_enrollment_ids": (string)[],"p_include_work"?: boolean }; Returns: {
              "deleted": number,"kept": number
            }[]
                           },
"delete_archived_examination":
{ Args: { "p_confirm_title": string,"p_examination_id": string }; Returns: string
                           },
"duplicate_examination":
{ Args: { "p_course_id"?: string,"p_examination_id": string,"p_title": string }; Returns: string
                           },
"examination_activity_summary":
{ Args: { "p_examination_id": string }; Returns: {
              "away_ms": number,"clipboard": number,"context_menu": number,"fullscreen_exits": number,"last_event_at": string,"leaves": number,"review_events": number,"session_id": string,"total": number,"warnings": number
            }[]
                           },
"examination_can_run":
{ Args: { "p_language_key": string,"p_question_id": string,"p_session_id": string }; Returns: boolean
                           },
"examination_is_locked":
{ Args: { "p_examination_id": string }; Returns: boolean
                           },
"examination_publish_problems":
{ Args: { "p_examination_id": string }; Returns: (string)[]
                           },
"examination_server_time":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"examination_session_timing":
{ Args: { "p_session_id": string }; Returns: {
              "closes_at": string,"pending_minutes": number,"resume_by": string,"running": boolean,"server_now": string,"status": Database["public"]['Enums']["session_status"]
            }[]
                           },
"examination_submission_summary":
{ Args: { "p_session_id": string }; Returns: {
              "graded_at": string,"language_key": string,"max_score": number,"passed_count": number,"public_results": Json,"question_id": string,"score": number,"scores_visible": boolean,"status": Database["public"]['Enums']["submission_status"],"submission_id": string,"submitted_at": string,"total_count": number
            }[]
                           },
"extend_examination_session":
{ Args: { "p_minutes": number,"p_reason"?: string,"p_session_id": string }; Returns: {
              "closes_at": string,"extra_seconds": number,"pending_minutes": number,"reopened": boolean,"status": Database["public"]['Enums']["session_status"],"waits_until": string
            }[]
                           },
"finish_examination_session":
{ Args: { "p_session_id": string }; Returns: {
              "status": Database["public"]['Enums']["session_status"],"submitted_at": string
            }[]
                           },
"get_session_activity_counts":
{ Args: { "p_session_id": string }; Returns: Json
                           },
"grade_submission_manually":
{ Args: { "p_note"?: string,"p_score": number,"p_submission_id": string }; Returns: {
              "answer": Json | null,
"auto_score": number | null,
"created_at": string,
"failed_count": number,
"final_score": number | null,
"graded_at": string | null,
"id": string,
"is_final": boolean,
"is_full_credit_placeholder": boolean,
"language_key": string | null,
"logic_feedback": Json | null,
"manual_score": number | null,
"max_score": number,
"passed_count": number,
"question_id": string,
"review_note": string | null,
"review_status": Database["public"]['Enums']["review_status"],
"reviewed_at": string | null,
"reviewed_by": string | null,
"session_id": string,
"source_code": string,
"status": Database["public"]['Enums']["submission_status"],
"submitted_at": string,
"total_count": number,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "submissions"
        isOneToOne: true
        isSetofReturn: false
      } },
"log_exam_activity":
{ Args: { "p_events": Json,"p_session_id": string }; Returns: Json
                           },
"preview_logic_answer":
{ Args: { "p_answer": Json,"p_question_id": string }; Returns: Json
                           },
"record_submission_grading":
{ Args: { "p_error"?: boolean,"p_results": Json,"p_submission_id": string }; Returns: {
              "answer": Json | null,
"auto_score": number | null,
"created_at": string,
"failed_count": number,
"final_score": number | null,
"graded_at": string | null,
"id": string,
"is_final": boolean,
"is_full_credit_placeholder": boolean,
"language_key": string | null,
"logic_feedback": Json | null,
"manual_score": number | null,
"max_score": number,
"passed_count": number,
"question_id": string,
"review_note": string | null,
"review_status": Database["public"]['Enums']["review_status"],
"reviewed_at": string | null,
"reviewed_by": string | null,
"session_id": string,
"source_code": string,
"status": Database["public"]['Enums']["submission_status"],
"submitted_at": string,
"total_count": number,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "submissions"
        isOneToOne: true
        isSetofReturn: false
      } },
"regrade_logic_submission":
{ Args: { "p_submission_id": string }; Returns: {
              "answer": Json | null,
"auto_score": number | null,
"created_at": string,
"failed_count": number,
"final_score": number | null,
"graded_at": string | null,
"id": string,
"is_final": boolean,
"is_full_credit_placeholder": boolean,
"language_key": string | null,
"logic_feedback": Json | null,
"manual_score": number | null,
"max_score": number,
"passed_count": number,
"question_id": string,
"review_note": string | null,
"review_status": Database["public"]['Enums']["review_status"],
"reviewed_at": string | null,
"reviewed_by": string | null,
"session_id": string,
"source_code": string,
"status": Database["public"]['Enums']["submission_status"],
"submitted_at": string,
"total_count": number,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "submissions"
        isOneToOne: true
        isSetofReturn: false
      } },
"reorder_exam_questions":
{ Args: { "p_examination_id": string,"p_question_ids": (string)[] }; Returns: undefined
                           },
"save_logic_answer":
{ Args: { "p_answer": Json,"p_question_id": string,"p_session_id": string }; Returns: {
              "revision": number,"saved_at": string
            }[]
                           },
"save_questions_to_bank":
{ Args: { "p_category_id": string,"p_question_ids": (string)[] }; Returns: number
                           },
"set_question_full_credit":
{ Args: { "p_full_credit": boolean,"p_question_id": string,"p_reason"?: string }; Returns: Json
                           },
"start_examination_session":
{ Args: { "p_examination_id": string }; Returns: {
              "deadline_at": string,"resumed": boolean,"session_id": string,"started_at": string,"status": Database["public"]['Enums']["session_status"]
            }[]
                           },
"submit_answer":
{ Args: { "p_language_key": string,"p_question_id": string,"p_session_id": string,"p_source_code": string }; Returns: {
              "submission_id": string,"submitted_at": string
            }[]
                           },
"write_audit_log":
{ Args: { "p_action": string,"p_actor_id": string,"p_details"?: Json,"p_ip_address"?: string,"p_record_id"?: string,"p_table_name"?: string,"p_user_agent"?: string }; Returns: undefined
                           }
          }
          Enums: {
            "activity_event_type": "session_start"|"session_resume"|"tab_hidden"|"tab_visible"|"window_blur"|"window_focus"|"fullscreen_enter"|"fullscreen_exit"|"copy"|"cut"|"paste"|"context_menu"|"before_unload"|"offline"|"online"|"seb_check_failed"|"session_submit","activity_severity": "info"|"warning"|"review_required","app_role": "student"|"teacher"|"admin","course_teacher_role": "owner"|"instructor"|"assistant","enrollment_status": "active"|"dropped","exam_status": "draft"|"published"|"closed"|"archived","grading_verdict": "accepted"|"wrong_answer"|"compilation_error"|"runtime_error"|"time_limit_exceeded"|"memory_limit_exceeded"|"internal_error","output_comparison": "exact"|"trim_trailing"|"ignore_whitespace","question_type": "code"|"multiple_choice"|"true_false"|"short_answer"|"essay"|"parsons"|"fill_blank"|"predict_output"|"find_bug","review_status": "not_required"|"required"|"in_review"|"reviewed","scoring_mode": "partial"|"all_or_nothing","session_status": "in_progress"|"submitted"|"auto_submitted"|"terminated","submission_status": "pending"|"grading"|"graded"|"error"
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
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            "activity_event_type": ["session_start", "session_resume", "tab_hidden", "tab_visible", "window_blur", "window_focus", "fullscreen_enter", "fullscreen_exit", "copy", "cut", "paste", "context_menu", "before_unload", "offline", "online", "seb_check_failed", "session_submit"],"activity_severity": ["info", "warning", "review_required"],"app_role": ["student", "teacher", "admin"],"course_teacher_role": ["owner", "instructor", "assistant"],"enrollment_status": ["active", "dropped"],"exam_status": ["draft", "published", "closed", "archived"],"grading_verdict": ["accepted", "wrong_answer", "compilation_error", "runtime_error", "time_limit_exceeded", "memory_limit_exceeded", "internal_error"],"output_comparison": ["exact", "trim_trailing", "ignore_whitespace"],"question_type": ["code", "multiple_choice", "true_false", "short_answer", "essay", "parsons", "fill_blank", "predict_output", "find_bug"],"review_status": ["not_required", "required", "in_review", "reviewed"],"scoring_mode": ["partial", "all_or_nothing"],"session_status": ["in_progress", "submitted", "auto_submitted", "terminated"],"submission_status": ["pending", "grading", "graded", "error"]
          }
        }
} as const
