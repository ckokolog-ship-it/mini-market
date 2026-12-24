-- UNINSTALL.sql -- removes all the tables of the mini market and their rows, as their owner:
--
--   sqlplus mm/<password>@FREEPDB1 @UNINSTALL.sql
set feedback off
-- a form or another session that uses a table holds it a moment: wait for it up to 60 seconds
-- (else ORA-00054 at once, e.g. at "create index if not exists" of a table a form has open)
alter session set ddl_lock_timeout = 60;
prompt == drop the package and the tables of the mini market
-- the shifts of the cashiers (MM_SHIFT.sql)
drop view if exists mm_shift_report;
drop package if exists mm_shifts;
drop table if exists mm_shift purge;
-- the fuels (MM_FUEL.sql; their tables in MM_TABLES.sql)
drop package if exists mm_fuels;
drop view if exists mm_fuel_reconcile;
drop view if exists mm_fuel_fill_state;
drop table if exists mm_fuel_dip purge;
drop table if exists mm_fuel_delivery purge;
drop table if exists mm_fuel_fill purge;
drop table if exists mm_fuel_nozzle purge;
drop table if exists mm_fuel_pump purge;
drop table if exists mm_fuel_tank purge;
drop table if exists mm_fuel_price purge;
drop table if exists mm_fuel purge;
-- the parts of cars (MM_PARTS.sql; their tables in MM_TABLES.sql)
drop package if exists mm_parts;
drop table if exists mm_part_fit purge;
drop table if exists mm_car purge;
drop table if exists mm_part_code purge;
drop table if exists mm_part_group purge;
-- the shifts into the payroll (MM_PY.sql)
drop view if exists mm_py_todo;
drop package if exists mm_py;
drop table if exists mm_py_sent purge;
drop table if exists mm_py_emp purge;
-- the documents into the general ledger (MM_GL.sql)
drop view if exists mm_gl_line;
drop view if exists mm_gl_todo;
drop view if exists mm_gl_head;
drop package if exists mm_gl;
drop table if exists mm_gl_sent purge;
drop table if exists mm_gl_map purge;
-- the shelf labels (MM_SHELF.sql)
drop view if exists mm_shelf_due;
drop package if exists mm_shelf;
drop table if exists mm_shelf_label purge;
-- the order proposal (MM_SUGGEST.sql: its columns go with MM_SUPPLIER and MM_ITEM)
drop package if exists mm_suggest;
-- the bank accounts (MM_BANK.sql)
drop package if exists mm_bank;
drop view if exists mm_bank_balance;
drop table if exists mm_bank_stmt purge;
drop table if exists mm_bank_import purge;
drop table if exists mm_bank_move purge;
begin
  for c in (select constraint_name from user_constraints where constraint_name = 'MM_PAYMENT_BANK_FK') loop
    execute immediate 'alter table mm_payment drop constraint ' || c.constraint_name;
  end loop;
end;
/
drop table if exists mm_bank_account purge;
-- the notifications (MM_NOTIFY.sql)
drop package if exists mm_notify;
drop table if exists mm_notify_outbox purge;
drop table if exists mm_notify_channel purge;
-- the services watched (MM_MONITOR.sql)
drop package if exists mm_watch;
drop table if exists mm_monitor_event purge;
drop table if exists mm_monitor purge;
-- the self-checkouts (MM_SCO.sql: they read the registers and the documents)
drop view if exists mm_sco_v;
drop package if exists mm_sco;
drop table if exists mm_sco_event purge;
drop table if exists mm_sco_state purge;
drop package if exists mm_core;
drop package if exists mm_text;
drop package if exists mm_pin;
drop package if exists mm_ledger;
drop package if exists mm_report;
drop package if exists mm_auth;
drop package if exists mm_months;
drop view if exists mm_partner_event;
drop view if exists mm_sales_day;
drop view if exists mm_vat_day;
drop view if exists mm_min_stock;
drop view if exists mm_sales_doc;
drop view if exists mm_consumption;
drop view if exists mm_warehouse_min_stock;
drop view if exists mm_item_warehouse;
drop view if exists mm_check;
drop view if exists mm_backup_state;
drop view if exists mm_scratch_pack;
drop view if exists mm_serial_check;
drop view if exists mm_doc_serials;
drop view if exists mm_item_avail;
drop view if exists mm_kit_avail;
drop view if exists mm_variant_grid;
drop view if exists mm_reservation_need;
drop table if exists mm_promo_item cascade constraints purge;
drop table if exists mm_promo cascade constraints purge;
drop table if exists mm_kit_component cascade constraints purge;
drop table if exists mm_ledger_row purge;
drop table if exists mm_setting purge;
drop table if exists mm_item_month purge;
drop table if exists mm_partner_month purge;
drop view if exists mm_audit_all;
drop package if exists mm_audit;
drop table if exists mm_audit_log purge;
drop view if exists mm_user_menu;
drop view if exists mm_user_right;
drop view if exists mm_role_right;
drop package if exists mm_rights;
drop table if exists mm_grant purge;
drop table if exists mm_object_item purge;
drop table if exists mm_object purge;
drop table if exists mm_user_role purge;
drop table if exists mm_role purge;
drop table if exists mm_auth_log purge;
drop table if exists mm_session purge;
drop table if exists mm_user purge;
drop table if exists mm_payment cascade constraints purge;
-- the standing orders (MM_STANDING.sql: its column of MM_RESERVATION goes with it, below)
drop package if exists mm_standings;
drop table if exists mm_standing_line cascade constraints purge;
drop table if exists mm_standing cascade constraints purge;
drop package if exists mm_delivery;
drop table if exists mm_delivery_stop cascade constraints purge;
drop table if exists mm_delivery_run cascade constraints purge;
drop table if exists mm_vehicle cascade constraints purge;
drop table if exists mm_reservation_line cascade constraints purge;
drop table if exists mm_reservation cascade constraints purge;
drop table if exists mm_pin_log cascade constraints purge;
drop table if exists mm_pin_user cascade constraints purge;
drop table if exists mm_secret cascade constraints purge;
drop table if exists mm_scratch_game cascade constraints purge;
drop table if exists mm_points cascade constraints purge;
drop table if exists mm_fifo_out cascade constraints purge;
drop table if exists mm_fifo cascade constraints purge;
drop table if exists mm_warehouse_min cascade constraints purge;
drop table if exists mm_tile cascade constraints purge;
drop view if exists mm_item_option_allowed;
drop view if exists mm_item_option_group;
drop table if exists mm_category_option cascade constraints purge;
drop table if exists mm_option_category cascade constraints purge;
drop table if exists mm_option_component cascade constraints purge;
drop table if exists mm_doc_line_option cascade constraints purge;
drop table if exists mm_item_option cascade constraints purge;
drop table if exists mm_option cascade constraints purge;
drop table if exists mm_option_group cascade constraints purge;
drop table if exists mm_tile_group cascade constraints purge;
drop table if exists mm_warehouse cascade constraints purge;
drop table if exists mm_serial cascade constraints purge;
drop table if exists mm_count_line cascade constraints purge;
drop table if exists mm_count cascade constraints purge;
drop table if exists mm_cash_move cascade constraints purge;
drop table if exists mm_stock_move cascade constraints purge;
drop table if exists mm_doc_line cascade constraints purge;
drop table if exists mm_doc cascade constraints purge;
drop table if exists mm_z_vat cascade constraints purge;
drop table if exists mm_z cascade constraints purge;
drop table if exists mm_register cascade constraints purge;
drop table if exists mm_doc_type cascade constraints purge;
drop table if exists mm_supplier cascade constraints purge;
drop table if exists mm_customer cascade constraints purge;
drop table if exists mm_item cascade constraints purge;
drop table if exists mm_category cascade constraints purge;
drop table if exists mm_color cascade constraints purge;
drop table if exists mm_size cascade constraints purge;
drop table if exists mm_vat cascade constraints purge;
prompt == MM UNINSTALL OK
exit
