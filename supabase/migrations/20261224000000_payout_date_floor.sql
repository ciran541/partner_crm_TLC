-- Payout dates can't be earlier than the case's closing (audit 1.6, 2026-12-14).
--
-- The API and screens only stopped FUTURE dates, so a typo could record a
-- payout dated before the case closed (or in 2002), which then sits in the
-- wrong month of the earnings statement and the finance charts.
--
-- One BEFORE INSERT trigger covers every way a payout row is written
-- (record_commission_payouts(), reverse_payout_batch(), the single-reversal
-- insert in /api/admin/insurance/payouts):
--   * a payment can't be dated before the closing date the agent confirmed
--     (closed_won_data.closed_at). Cases without one (old imports) are not
--     checked: their only other date is updated_at, which moves with any edit.
--   * a reversal can't be dated before the payment it reverses.
-- Existing rows are untouched (rows are permanent anyway).

CREATE OR REPLACE FUNCTION public.commission_payouts_date_floor()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_closed date;
    v_name   text;
    v_orig   date;
BEGIN
    IF NEW.reverses IS NOT NULL THEN
        SELECT p.paid_on INTO v_orig FROM public.commission_payouts p WHERE p.id = NEW.reverses;
        IF v_orig IS NOT NULL AND NEW.paid_on < v_orig THEN
            RAISE EXCEPTION 'A reversal can''t be dated before the payment it reverses (%).', to_char(v_orig, 'DD Mon YYYY')
                USING ERRCODE = 'P0001';
        END IF;
        RETURN NEW;
    END IF;

    SELECT CASE WHEN COALESCE(c.closed_won_data ->> 'closed_at', '') ~ '^\d{4}-\d{2}-\d{2}'
                THEN substring(c.closed_won_data ->> 'closed_at' FROM 1 FOR 10)::date END,
           c.client_name
      INTO v_closed, v_name
      FROM public.cases c WHERE c.id = NEW.case_id;

    IF v_closed IS NOT NULL AND NEW.paid_on < v_closed THEN
        RAISE EXCEPTION 'The payment date for % can''t be before the case closed (%).',
            COALESCE(NULLIF(btrim(v_name), ''), 'this case'), to_char(v_closed, 'DD Mon YYYY')
            USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS commission_payouts_date_floor ON public.commission_payouts;
CREATE TRIGGER commission_payouts_date_floor
    BEFORE INSERT ON public.commission_payouts
    FOR EACH ROW EXECUTE FUNCTION public.commission_payouts_date_floor();
