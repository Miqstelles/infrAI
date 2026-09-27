-- NULL means unknown, never free. Existing quoted alternatives are unchanged.
ALTER TABLE public.architecture_alternatives
  ALTER COLUMN estimated_monthly_cost DROP NOT NULL,
  ADD COLUMN architecture_spec JSONB;

ALTER TABLE public.architecture_alternatives
  ADD CONSTRAINT architecture_alternatives_cost_or_spec_check
  CHECK (
    (estimated_monthly_cost IS NOT NULL AND architecture_spec IS NULL) OR
    (estimated_monthly_cost IS NULL AND architecture_spec IS NOT NULL AND
      jsonb_typeof(architecture_spec) = 'object' AND
      (architecture_spec ->> 'provider') IS NOT DISTINCT FROM 'aws' AND
      jsonb_typeof(architecture_spec -> 'services') IS NOT DISTINCT FROM 'array' AND
      jsonb_array_length(architecture_spec -> 'services') BETWEEN 1 AND 4)
  );

-- Preserve completed recommendation integrity and all immutability triggers.
-- Quoted alternatives still require price-backed items; unpriced alternatives
-- instead require their approved specification and may not contain priced items.
CREATE OR REPLACE FUNCTION public.validate_completed_recommendation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'CONCLUIDA' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.architecture_alternatives
      WHERE recommendation_id = NEW.id
    ) THEN
      RAISE EXCEPTION 'a completed recommendation must have at least one alternative';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.architecture_alternatives AS alternative
      WHERE alternative.recommendation_id = NEW.id AND (
        (alternative.estimated_monthly_cost IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.infrastructure_items AS item
          WHERE item.alternative_id = alternative.id
        )) OR
        (alternative.estimated_monthly_cost IS NULL AND (
          alternative.architecture_spec IS NULL OR EXISTS (
            SELECT 1 FROM public.infrastructure_items AS item
            WHERE item.alternative_id = alternative.id
          )
        ))
      )
    ) THEN
      RAISE EXCEPTION 'completed alternatives require priced items or an unpriced architecture specification';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
