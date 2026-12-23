/**
 * FormRenderer - Main form component
 * Sprint 1: Form Foundation
 * Sprint 2: Conditional field visibility (showWhen)
 * Sprint 4: Form state persistence
 */

import { Component, createSignal, For, Show, createEffect, onCleanup, untrack } from 'solid-js'
import { FormFieldRenderer } from './FormFieldRenderer'
import type { UIComponent, FormComponentParams, FormFieldParams } from '../types'
import { useAction } from '../hooks/useAction'
import { validateFormData } from '../services/validation'
import { evaluateCondition } from '../hooks/useConditionalField'
import { useFormPersistence } from '../hooks/useFormPersistence'
import { useTelemetry } from '../context/MCPUITelemetryContext'
import { useMCPUIConfig } from '../context/MCPUIConfigContext'
import { formatMCPUIString, useMCPUIStrings } from '../context/MCPUIStringsContext'

export interface FormRendererProps {
  component: UIComponent
  onSubmit?: (data: Record<string, any>) => void
  onError?: (errors: Record<string, string>) => void
}

/**
 * Get default value for a field type
 */
function getFieldDefault(type: FormFieldParams['type']): any {
  switch (type) {
    case 'checkbox':
      return false
    case 'number':
      return undefined
    case 'select':
    case 'radio':
      return ''
    default:
      return ''
  }
}

export const FormRenderer: Component<FormRendererProps> = (props) => {
  const hostConfig = useMCPUIConfig()
  const strings = useMCPUIStrings()
  /**
   * The end-user validation wording, read from the chrome strings and
   * injected into the pure validators (which cannot reach the context).
   */
  const validationMessages = () => ({
    required: strings.fieldRequired,
    mustBeChecked: strings.fieldMustBeChecked,
    minLength: strings.fieldMinLength,
    maxLength: strings.fieldMaxLength,
    invalidPattern: strings.fieldInvalidPattern,
    invalidEmail: strings.fieldInvalidEmail,
    invalidNumber: strings.fieldInvalidNumber,
    minValue: strings.fieldMinValue,
    maxValue: strings.fieldMaxValue,
    minDate: strings.fieldMinDate,
    maxDate: strings.fieldMaxDate,
    invalidOption: strings.fieldInvalidOption,
    invalidFormat: strings.fieldInvalidFormat,
  })
  const params = () => props.component.params as FormComponentParams
  const [formData, setFormData] = createSignal<Record<string, any>>(untrack(() => Object.fromEntries(
    params().fields.map(field => [field.name, field.prefill ?? field.defaultValue ?? getFieldDefault(field.type)]),
  )))
  const [errors, setErrors] = createSignal<Record<string, string>>({})
  const [isSubmitting, setIsSubmitting] = createSignal(false)
  const { execute } = useAction()
  const telemetry = useTelemetry()

  // Form persistence (Sprint 4)

  /**
   * Get fields that are currently visible based on showWhen conditions
   */
  const getVisibleFields = (): FormFieldParams[] => {
    return params().fields.filter((field) => {
      if (!field.showWhen) return true
      return evaluateCondition(field.showWhen, formData())
    })
  }

  // Auto-submit countdown state (v4.2.0)
  const [countdown, setCountdown] = createSignal<number | null>(null)
  let countdownTimer: ReturnType<typeof setInterval> | null = null
  const [userInteracted, setUserInteracted] = createSignal(false)

  const clearCountdownTimer = () => {
    if (countdownTimer) {
      clearInterval(countdownTimer)
      countdownTimer = null
    }
  }

  let formElement: HTMLFormElement | undefined

  const cancelCountdown = () => {
    clearCountdownTimer()
    setCountdown(null)
  }

  const handleUserInteraction = () => {
    if (!userInteracted()) {
      setUserInteracted(true)
      cancelCountdown()
    }
  }

  onCleanup(clearCountdownTimer)

  /**
   * Check if all required fields have prefill values. Without any required
   * field there is nothing to confirm, so the form is not ready by itself.
   */
  const allRequiredPrefilled = (): boolean => {
    const required = params().fields.filter((f) => f.required)
    return required.length > 0 && required.every((f) => f.prefill != null)
  }

  // Initialize form data with default values, applying prefill (v4.2.0)
  const initializeForm = (clearStorage = false) => {
    const initial: Record<string, any> = {}
    for (const field of params().fields) {
      // prefill takes priority over defaultValue
      initial[field.name] = field.prefill ?? field.defaultValue ?? getFieldDefault(field.type)
    }
    setFormData(initial)
    setErrors({})

    // Clear persisted data if requested
    if (clearStorage && clearPersisted) {
      clearPersisted()
    }
  }

  // Setup persistence if persistKey is provided (Sprint 4)
  const persistence = useFormPersistence({
    get persistKey() { return params().persistKey || '' },
    formData,
    setFormData,
    get excludeFields() { return params().excludeFromPersistence },
    get expiresIn() { return params().persistExpiresIn },
    get storage() { return params().persistKey ? undefined : null },
  })
  const clearPersisted = persistence.clearPersisted

  // Auto-submit countdown (v4.2.0)
  createEffect(() => ({ delay: hostConfig.allowAutoSubmit ? params().autoSubmitDelay : undefined,
    prefilled: allRequiredPrefilled(), interacted: userInteracted() }), ({ delay, prefilled, interacted }) => {
    if (!delay || !prefilled || interacted) return

    let remaining = Math.ceil(delay / 1000)
    setCountdown(remaining)

    countdownTimer = setInterval(() => {
      remaining--
      if (remaining <= 0) {
        cancelCountdown()
        // Trigger submit programmatically
        formElement?.requestSubmit()
      } else {
        setCountdown(remaining)
      }
    }, 1000)
    return () => { if (countdownTimer) clearInterval(countdownTimer); countdownTimer = null }
  })

  const handleFieldChange = (name: string, value: any) => {
    handleUserInteraction()
    setFormData((prev) => ({ ...prev, [name]: value }))
    // Clear error on change
    if (errors()[name]) {
      setErrors((prev) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { [name]: _removed, ...rest } = prev
        return rest
      })
    }
  }

  const handleSubmit = async (e: Event) => {
    e.preventDefault()
    setIsSubmitting(true)
    setErrors({})

    // Get only visible fields for validation and submission
    const visibleFields = getVisibleFields()
    const visibleFieldNames = new Set(visibleFields.map((f) => f.name))

    // Filter form data to only include visible fields
    const visibleFormData: Record<string, any> = {}
    for (const [key, value] of Object.entries(formData())) {
      if (visibleFieldNames.has(key)) {
        visibleFormData[key] = value
      }
    }

    // Validate only visible fields
    const validationResult = validateFormData(visibleFormData, visibleFields, validationMessages())
    if (!validationResult.valid) {
      setErrors(validationResult.errors)
      setIsSubmitting(false)
      props.onError?.(validationResult.errors)
      return
    }

    // Submit via tool call if specified
    if (params().submitAction?.toolName) {
      try {
        const result = await execute(params().submitAction!.toolName, {
          ...params().submitAction!.params,
          formData: visibleFormData,
        })
        if (!result.success) {
          setErrors({ _form: result.error || strings.formSubmissionFailed })
          setIsSubmitting(false)
          props.onError?.({ _form: result.error || strings.formSubmissionFailed })
          return
        }
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : strings.formSubmissionFailed
        setErrors({ _form: errorMessage })
        setIsSubmitting(false)
        props.onError?.({ _form: errorMessage })
        return
      }
    }

    // Clear persisted data on successful submit
    if (clearPersisted) {
      clearPersisted()
    }

    // Telemetry: action:dispatched on successful submit (B.5 — v5.6.0).
    // Privacy: only the action name (toolName or 'submit'), NO form values.
    if (telemetry) {
      telemetry.dispatch({
        type: 'action:dispatched',
        id: props.component.id,
        componentType: 'form',
        actionName: params().submitAction?.toolName ?? 'submit',
        ts: Date.now(),
      })
    }

    props.onSubmit?.(visibleFormData)
    setIsSubmitting(false)
  }

  const layoutClass = () => {
    switch (params().layout) {
      case 'horizontal':
        return 'grid grid-cols-2 gap-4'
      case 'inline':
        return 'flex flex-wrap gap-4 items-end'
      default:
        return 'space-y-4'
    }
  }

  return (
    <div class="mcp-ui-root w-full bg-[color:var(--mcp-ui-surface,var(--color-white,#fff))] dark:bg-[color:var(--mcp-ui-surface,var(--color-gray-800,#1f2937))] rounded-lg shadow-[var(--mcp-ui-shadow,var(--shadow-sm))] border border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))] p-4">
      <Show when={params().title}>
        <h3 class="text-lg font-semibold text-[color:var(--mcp-ui-fg,var(--color-gray-900,#111827))] dark:text-[color:var(--mcp-ui-fg,var(--color-white,#fff))] mb-4">
          {params().title}
        </h3>
      </Show>

      <form
        ref={(element) => {
          formElement = element
        }}
        id={`form-${props.component.id}`}
        onSubmit={handleSubmit}
        novalidate
      >
        {/* Proposal 3: prefill summary */}
        <Show when={params().fields.some((f) => f.prefill != null)}>
          {(() => {
            const prefilled = params().fields.filter((f) => f.prefill != null).length
            const total = params().fields.length
            return (
              <p class="text-xs text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))] mb-3">
                {formatMCPUIString(
                  prefilled === 1 ? strings.formPrefilledOne : strings.formPrefilledMany,
                  { count: prefilled, total }
                )}
              </p>
            )
          })()}
        </Show>
        <div class={layoutClass()}>
          <For each={params().fields}>
            {(field) => (
              <FormFieldRenderer
                field={field}
                value={formData()[field.name]}
                error={errors()[field.name]}
                onChange={(value) => handleFieldChange(field.name, value)}
                disabled={isSubmitting() || field.disabled}
                formData={formData}
              />
            )}
          </For>
        </div>

        <Show when={errors()._form}>
          <div class="mt-4 p-3 bg-[color:var(--mcp-ui-danger-soft,var(--color-red-50))] dark:bg-[color:var(--mcp-ui-danger-soft,color-mix(in_oklab,var(--color-red-900)_20%,transparent))] border border-[color:var(--mcp-ui-danger-border,var(--color-red-200))] dark:border-[color:var(--mcp-ui-danger-border,var(--color-red-800))] rounded-md">
            <p class="text-sm text-[color:var(--mcp-ui-danger,var(--color-red-600))] dark:text-[color:var(--mcp-ui-danger,var(--color-red-400))]" role="alert">
              {errors()._form}
            </p>
          </div>
        </Show>

        {/* Auto-submit countdown (v4.2.0) */}
        <Show when={countdown() != null}>
          <div class="mt-4 flex items-center gap-3 p-3 bg-[color:var(--mcp-ui-accent-soft,var(--color-blue-50))] dark:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_20%,transparent))] border border-[color:var(--mcp-ui-accent-border,var(--color-blue-200))] dark:border-[color:var(--mcp-ui-accent-border,var(--color-blue-800))] rounded-md">
            <span class="text-sm text-[color:var(--mcp-ui-accent,var(--color-blue-700))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-300))]">
              {formatMCPUIString(strings.formSubmitCountdown, {
                label: params().submitLabel || strings.submit,
                seconds: countdown()!,
              })}
            </span>
            <button
              type="button"
              onClick={() => { cancelCountdown(); setUserInteracted(true) }}
              class="text-sm text-[color:var(--mcp-ui-accent,var(--color-blue-600))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))] underline hover:text-[color:var(--mcp-ui-accent,var(--color-blue-800))] dark:hover:text-[color:var(--mcp-ui-accent,var(--color-blue-200))]"
            >
              {strings.cancel}
            </button>
          </div>
        </Show>

        <div class="flex gap-2 pt-4 mt-4 border-t border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))]">
          <button
            type="submit"
            disabled={isSubmitting()}
            class="px-4 py-2 bg-[color:var(--mcp-ui-accent,var(--color-blue-600))] text-[color:var(--mcp-ui-accent-fg,var(--color-white,#fff))] rounded-md hover:bg-[color:var(--mcp-ui-accent-hover,var(--color-blue-700))] focus:outline-none focus:ring-2 focus:ring-[color:var(--mcp-ui-focus,var(--color-blue-500))] focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {isSubmitting() ? (
              <span class="flex items-center gap-2">
                <span class="animate-spin h-4 w-4 border-2 border-[color:var(--mcp-ui-border,var(--color-white,#fff))] border-t-transparent rounded-full" />
                {strings.formSubmitting}
              </span>
            ) : (
              params().submitLabel || strings.submit
            )}
          </button>
          <Show when={params().showReset}>
            <button
              type="button"
              onClick={() => initializeForm(true)}
              disabled={isSubmitting()}
              class="px-4 py-2 border border-[color:var(--mcp-ui-border,var(--color-gray-300,#d1d5db))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-600,#4b5563))] text-[color:var(--mcp-ui-fg,var(--color-gray-700,#374151))] dark:text-[color:var(--mcp-ui-fg,var(--color-gray-300,#d1d5db))] rounded-md hover:bg-[color:var(--mcp-ui-surface-hover,var(--color-gray-50,#f9fafb))] dark:hover:bg-[color:var(--mcp-ui-surface-hover,var(--color-gray-700,#374151))] focus:outline-none focus:ring-2 focus:ring-[color:var(--mcp-ui-focus,var(--color-gray-500,#6b7280))] focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {strings.formReset}
            </button>
          </Show>
        </div>
      </form>
    </div>
  )
}
