import { Camera, Dumbbell, Keyboard, MessageSquareText } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAvatarCapture } from '../avatar/AvatarCaptureContext'
import type { ExerciseTextCandidate, ExerciseTextParseResult } from '../../domain/parseExerciseText'
import { exerciseWriteErrorMessage } from '../../lib/exerciseWriteError'
import { expenseWriteErrorMessage } from '../../lib/expenseWriteError'
import { useRecords } from '../../state/useRecords'
import type { ExpenseData, ExpenseDraft, ExerciseData, ExerciseDraft } from '../../types/records'
import type { ReceiptCandidate } from '../../types/receipt'
import type { FitnessScreenshotCandidate } from '../../types/fitnessScreenshot'
import { Button } from '../ui/button'
import { capturePressFeedback } from '../ui/pressFeedback'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '../ui/dialog'
import { ExpenseForm } from './ExpenseForm'
import { ExerciseForm } from './ExerciseForm'
import { ExerciseTextCaptureForm } from './ExerciseTextCaptureForm'
import { FitnessScreenshotCaptureForm } from './FitnessScreenshotCaptureForm'
import { ReviewExercise } from './ReviewExercise'
import { ReviewExpense } from './ReviewExpense'
import type { ReceiptRecognition } from '../../ocr/receiptRecognition'
import { ReceiptCaptureForm, type ReceiptRecognitionSource } from './ReceiptCaptureForm'
import { useCaptureExit, useCapturePrivacy } from '../../privacy/useCapturePrivacy'
import { useOcrSubject, useReceiptRoute } from '../../ocr/useOcrMode'
import { stagingBuildInfo } from '../../pwa/stagingBuildInfo'
import { diagnosticBuild } from '../../services/diagnosticAccess'
import { TextCaptureForm } from './TextCaptureForm'

type CaptureStep = 'menu' | 'expense' | 'expense-text' | 'expense-receipt' | 'expense-receipt-edit' | 'expense-receipt-manual-date' | 'expense-review' | 'exercise' | 'exercise-text' | 'exercise-screenshot' | 'exercise-review'

type CaptureProps = { children: ReactNode; requireUnlock?: boolean }

export function CaptureSheet(props: CaptureProps) {
  const subject = useOcrSubject()
  return <AccountCaptureSheet key={subject} {...props} />
}

function AccountCaptureSheet({ children, requireUnlock }: CaptureProps) {
  const privacy = useCapturePrivacy()
  const [receiptRoute] = useReceiptRoute()
  const diagnostic = diagnosticBuild && receiptRoute === 'cloud-first'
  const deviceOnly = Boolean(stagingBuildInfo) || receiptRoute === 'manual' || receiptRoute === 'local-only'
  const {
    drafts,
    discardDraft,
    createExpenseDraft,
    updateExpenseDraft,
    confirmExpenseDraft,
    createExerciseDraft,
    updateExerciseDraft,
    confirmExerciseDraft,
  } = useRecords()
  const [open, setOpen] = useState(false)
  const [sheetElement, setSheetElement] = useState<HTMLDivElement | null>(null)
  const [avatarOwner] = useState(() => Symbol('capture-sheet'))
  const [step, setStep] = useState<CaptureStep>('menu')
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null)
  const [isConfirming, setIsConfirming] = useState(false)
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [hasUnsavedFormChanges, setHasUnsavedFormChanges] = useState(false)
  const [receiptCandidate, setReceiptCandidate] = useState<ReceiptCandidate | null>(null)
  const [recognition, setRecognition] = useState<ReceiptRecognition | null>(null)
  const [receiptSource, setReceiptSource] = useState<ReceiptRecognitionSource | null>(null)
  const stagingReceipt = Boolean(stagingBuildInfo && (receiptSource === 'gemini' || receiptSource === 'device-trial'))
  const [discardConfirmationOpen, setDiscardConfirmationOpen] = useState(false)
  const avatarAnchor = useMemo(() => open && sheetElement
    ? { owner: avatarOwner, sheet: sheetElement, suspended: discardConfirmationOpen }
    : null, [open, sheetElement, avatarOwner, discardConfirmationOpen])
  useAvatarCapture(avatarAnchor, avatarOwner)
  const [exerciseText, setExerciseText] = useState('')
  const [exerciseTextError, setExerciseTextError] = useState<string | null>(null)
  const [exerciseTextCandidate, setExerciseTextCandidate] = useState<ExerciseTextCandidate | null>(null)
  const [fitnessCandidate, setFitnessCandidate] = useState<FitnessScreenshotCandidate | null>(null)
  const [stepHeight, setStepHeight] = useState<number | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  const [stepContent, setStepContent] = useState<HTMLDivElement | null>(null)
  const [closingDraft, setClosingDraft] = useState<ExpenseDraft | ExerciseDraft | null>(null)
  const confirmInFlight = useRef(false)
  const activeExpenseDraft = drafts.find(
    (draft): draft is ExpenseDraft => draft.kind === 'expense' && draft.id === activeDraftId,
  )
  const activeExerciseDraft = drafts.find(
    (draft): draft is ExerciseDraft => draft.kind === 'exercise' && draft.id === activeDraftId,
  )
  const visibleExpenseDraft = activeExpenseDraft ?? (!open && closingDraft?.kind === 'expense' ? closingDraft : undefined)
  const visibleExerciseDraft = activeExerciseDraft ?? (!open && closingDraft?.kind === 'exercise' ? closingDraft : undefined)

  useLayoutEffect(() => {
    if (!open || !stepContent) return
    const content = stepContent
    const measure = () => {
      const height = content.offsetHeight
      if (height > 0) setStepHeight(height)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(content)
    return () => observer.disconnect()
  }, [open, stepContent])

  useEffect(() => {
    if (!successMessage) return
    const timeout = window.setTimeout(() => setSuccessMessage(null), 4000)
    return () => window.clearTimeout(timeout)
  }, [successMessage])

  function clearCaptureState() {
    setStep('menu')
    setActiveDraftId(null)
    setConfirmError(null)
    setHasUnsavedFormChanges(false)
    setReceiptCandidate(null)
    setReceiptSource(null)
    setRecognition(null)
    setDiscardConfirmationOpen(false)
    setExerciseText('')
    setExerciseTextError(null)
    setExerciseTextCandidate(null)
    setFitnessCandidate(null)
    setStepHeight(null)
    setClosingDraft(null)
  }

  useCaptureExit(() => {
    if (!open || !step.startsWith('expense')) return
    if (activeExpenseDraft && !confirmInFlight.current) discardDraft(activeExpenseDraft.id)
    clearCaptureState()
    setOpen(false)
  })

  function resetAndClose() {
    if (step.startsWith('expense')) clearCaptureState()
    else setClosingDraft(activeExerciseDraft ?? null)
    setOpen(false)
    setDiscardConfirmationOpen(false)
  }

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      const showMenu = () => {
        clearCaptureState()
        setSuccessMessage(null)
        setOpen(true)
      }
      if (requireUnlock) privacy.enter(showMenu)
      else showMenu()
      return
    }

    if (isConfirming) return
    if (activeDraftId || hasUnsavedFormChanges) {
      setDiscardConfirmationOpen(true)
      return
    }

    resetAndClose()
  }

  function handleDiscard() {
    if (activeDraftId) discardDraft(activeDraftId)
    resetAndClose()
  }

  function handleExpenseReview(data: ExpenseData) {
    // 合成验收只检查编辑页，在草稿进入共享数据层之前就结束。
    if (privacy.concealed) return
    if (stagingReceipt) { resetAndClose(); return }
    if (activeExpenseDraft) {
      updateExpenseDraft(activeExpenseDraft.id, data)
    } else {
      setActiveDraftId(createExpenseDraft(data))
    }
    setHasUnsavedFormChanges(false)
    setConfirmError(null)
    setStep('expense-review')
  }

  function handleExerciseReview(data: ExerciseData) {
    if (activeExerciseDraft) {
      updateExerciseDraft(activeExerciseDraft.id, data)
    } else {
      setActiveDraftId(createExerciseDraft(data))
    }
    setHasUnsavedFormChanges(false)
    setConfirmError(null)
    setStep('exercise-review')
  }

  function handleExerciseTextContinue(result: ExerciseTextParseResult) {
    if (result.kind === 'empty') {
      setExerciseTextError('Describe an activity and duration, like running 45min.')
      return
    }
    setExerciseTextError(null)
    if (result.kind === 'complete') {
      handleExerciseReview(result.data)
      return
    }
    setExerciseTextCandidate(result.candidate)
    setHasUnsavedFormChanges(true)
    setStep('exercise')
  }

  function handleFitnessContinue(candidate: FitnessScreenshotCandidate) {
    setFitnessCandidate(candidate)
    setHasUnsavedFormChanges(true)
    if (candidate.needsEdit || !candidate.activity || !candidate.durationSeconds || !candidate.occurredAt) {
      setStep('exercise')
      return
    }
    handleExerciseReview({
      activity: candidate.activity, durationSeconds: candidate.durationSeconds,
      occurredAt: candidate.occurredAt, source: 'fitness_screenshot',
      ...(candidate.distanceMetres === undefined ? {} : { distanceMetres: candidate.distanceMetres }),
      ...(candidate.metricsSource === undefined ? {} : { metricsSource: candidate.metricsSource }),
      ...(candidate.reportedActiveCaloriesKcal === undefined ? {} : { reportedActiveCaloriesKcal: candidate.reportedActiveCaloriesKcal }),
      ...(candidate.reportedTotalCaloriesKcal === undefined ? {} : { reportedTotalCaloriesKcal: candidate.reportedTotalCaloriesKcal }),
      ...(candidate.reportedAverageHeartRateBpm === undefined ? {} : { reportedAverageHeartRateBpm: candidate.reportedAverageHeartRateBpm }),
      ...(candidate.reportedSteps === undefined ? {} : { reportedSteps: candidate.reportedSteps }),
    })
  }

  async function handleExpenseConfirm() {
    if (privacy.concealed || stagingReceipt || !activeExpenseDraft || confirmInFlight.current) return

    confirmInFlight.current = true
    setIsConfirming(true)
    setConfirmError(null)
    try {
      await confirmExpenseDraft(activeExpenseDraft.id)
      resetAndClose()
    } catch (error) {
      setConfirmError(expenseWriteErrorMessage(error, 'create'))
    } finally {
      confirmInFlight.current = false
      setIsConfirming(false)
    }
  }

  async function handleExerciseConfirm() {
    if (!activeExerciseDraft || confirmInFlight.current) return

    confirmInFlight.current = true
    setIsConfirming(true)
    setConfirmError(null)
    try {
      await confirmExerciseDraft(activeExerciseDraft.id)
      resetAndClose()
      setSuccessMessage('Exercise saved')
    } catch (error) {
      setConfirmError(exerciseWriteErrorMessage(error, 'create'))
    } finally {
      confirmInFlight.current = false
      setIsConfirming(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent
        ref={setSheetElement}
        data-eden-capture="true"
        {...capturePressFeedback}
        variant="capture"
        closeDisabled={isConfirming || discardConfirmationOpen}
        onEscapeKeyDown={(event) => {
          if (discardConfirmationOpen) {
            setDiscardConfirmationOpen(false)
            event.preventDefault()
          }
        }}
        className="sm:w-[min(38rem,calc(100vw-2rem))]"
      >
        <div className="capture-scroll-region" style={{ height: stepHeight ?? undefined }}>
          <div ref={setStepContent} key={step} className="capture-step">
        {privacy.concealed && step.startsWith('expense') && step !== 'expense-receipt' &&
          <div role="status">
            <p>Financial details hidden.</p>
            {privacy.locked && <Button type="button" onClick={privacy.requestUnlock}>Unlock financial values</Button>}
          </div>}
        {step === 'menu' && (
          <>
            <DialogTitle className="pr-12 text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Capture
            </DialogTitle>
            <DialogDescription className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">
              Choose a method. Review before confirming.
            </DialogDescription>
            <div className="mt-6 space-y-6">
              <section aria-labelledby="capture-expense-heading">
                <h2 id="capture-expense-heading" className="section-label mb-3">Expense</h2>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    aria-label="Expense Manual"
                    className="capture-method capture-method-expense"
                    onClick={() => privacy.enter(() => {
                      setHasUnsavedFormChanges(false)
                      setStep('expense')
                    })}
                  >
                    <Keyboard aria-hidden="true" size={20} strokeWidth={1.8} />
                    <span>Manual</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Expense Text"
                    className="capture-method capture-method-expense"
                    onClick={() => privacy.enter(() => {
                      setHasUnsavedFormChanges(false)
                      setStep('expense-text')
                    })}
                  >
                    <MessageSquareText aria-hidden="true" size={20} strokeWidth={1.8} />
                    <span>Text</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Expense Receipt"
                    className="capture-method capture-method-expense"
                    onClick={() => privacy.enter(() => {
                      setHasUnsavedFormChanges(false)
                      setStep('expense-receipt')
                    })}
                  >
                    <Camera aria-hidden="true" size={20} strokeWidth={1.8} />
                    <span>Receipt</span>
                  </button>
                </div>
              </section>
              <section aria-labelledby="capture-exercise-heading" className="border-t border-[var(--border-subtle)] pt-5">
                <h2 id="capture-exercise-heading" className="section-label mb-3">Exercise</h2>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    aria-label="Exercise Manual"
                    className="capture-method capture-method-exercise"
                    onClick={() => {
                      setExerciseTextCandidate(null)
                      setHasUnsavedFormChanges(false)
                      setStep('exercise')
                    }}
                  >
                    <Dumbbell aria-hidden="true" size={20} strokeWidth={1.8} />
                    <span>Manual</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Exercise Text"
                    className="capture-method capture-method-exercise"
                    onClick={() => {
                      setHasUnsavedFormChanges(false)
                      setStep('exercise-text')
                    }}
                  >
                    <MessageSquareText aria-hidden="true" size={20} strokeWidth={1.8} />
                    <span>Text</span>
                  </button>
                  <button type="button" aria-label={deviceOnly ? 'Enter fitness manually' : 'Exercise Fitness Screenshot'} className="capture-method capture-method-exercise"
                    onClick={() => { setFitnessCandidate(null); setHasUnsavedFormChanges(false); setStep(deviceOnly ? 'exercise' : 'exercise-screenshot') }}>
                    <Camera aria-hidden="true" size={20} strokeWidth={1.8} />
                      <span className="max-w-full text-center text-xs leading-4">{deviceOnly ? 'Fitness manual' : <>Fitness<br />Screenshot</>}</span>
                  </button>
                </div>
              </section>
            </div>
          </>
        )}

        {(step === 'expense' || step === 'expense-receipt-manual-date') && (
          <>
            <DialogTitle className="pr-12 text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Quick Expense
            </DialogTitle>
            <DialogDescription className="mt-2 mb-6 text-sm leading-6 text-[var(--text-secondary)]">
              Capture the essentials now. Nothing is trusted until you confirm it.
            </DialogDescription>
            <ExpenseForm
              recognition={recognition}
              concealed={privacy.concealed}
              initialData={activeExpenseDraft?.data}
              startWithEmptyDate={step === 'expense-receipt-manual-date'}
              submitLabel="Review"
              onSubmit={handleExpenseReview}
              onCancel={() => {
                setHasUnsavedFormChanges(false)
                setStep(activeExpenseDraft ? 'expense-review' : 'menu')
              }}
              onDirtyChange={setHasUnsavedFormChanges}
            />
          </>
        )}

        {step === 'expense-text' && (
          <>
            <DialogTitle className="pr-12 text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Text Capture
            </DialogTitle>
            <DialogDescription className="mt-2 mb-6 text-sm leading-6 text-[var(--text-secondary)]">
              Describe one expense, then review it before confirming.
            </DialogDescription>
            <TextCaptureForm
              concealed={privacy.concealed}
              onContinue={handleExpenseReview}
              onCancel={() => {
                setHasUnsavedFormChanges(false)
                setStep('menu')
              }}
              onManual={() => {
                setHasUnsavedFormChanges(false)
                setStep('expense')
              }}
              onDirtyChange={setHasUnsavedFormChanges}
            />
          </>
        )}

        {step === 'expense-receipt' && (
          <>
              <DialogTitle className="pr-12 text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
                {diagnostic ? 'Diagnostic Validation' : 'Receipt Capture'}
              </DialogTitle>
              <DialogDescription className={diagnostic ? 'sr-only' : 'mt-2 mb-6 text-sm leading-6 text-[var(--text-secondary)]'}>
                {diagnostic ? 'Review a redacted image without saving a transaction.' : 'Choose or paste one receipt image, then edit what was read.'}
              </DialogDescription>
            <ReceiptCaptureForm
              onContinue={(candidate, source, details) => {
                setRecognition(details)
                setReceiptCandidate(candidate)
                setReceiptSource(source)
                setHasUnsavedFormChanges(true)
                setStep('expense-receipt-edit')
              }}
              onCancel={() => {
                setHasUnsavedFormChanges(false)
                setStep('menu')
              }}
              onManual={(missingReceiptDate) => {
                setReceiptCandidate(null)
                setReceiptSource(null)
                setRecognition(null)
                setHasUnsavedFormChanges(false)
                setStep(missingReceiptDate ? 'expense-receipt-manual-date' : 'expense')
              }}
              onDirtyChange={setHasUnsavedFormChanges}
            />
          </>
        )}

        {step === 'expense-receipt-edit' && receiptCandidate && (
          <>
            <DialogTitle className="pr-12 text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Edit receipt expense
            </DialogTitle>
            <DialogDescription className="mt-2 mb-6 text-sm leading-6 text-[var(--text-secondary)]">
              {stagingReceipt
                ? 'Staging test only. Record the source, extracted fields and status, then finish. Saving is disabled.'
                : 'Check every field before review.'} The receipt image is no longer kept.
            </DialogDescription>
            {!privacy.concealed && receiptCandidate.amountIssue && (
              <p className="mb-5 text-sm text-[var(--text-secondary)]">
                {receiptCandidate.amountIssue === 'ambiguous'
                  ? 'Several totals were found. Enter the correct amount.'
                  : 'A clear total was not found. Enter the amount.'}
              </p>
            )}
            <ExpenseForm
              recognition={recognition}
              concealed={privacy.concealed}
              receiptCandidate={receiptCandidate}
              startWithEmptyDate={!receiptCandidate.occurredAt}
              submitLabel={stagingReceipt ? 'Finish test without saving' : 'Review'}
              onSubmit={handleExpenseReview}
              onCancel={() => {
                setReceiptCandidate(null)
                setReceiptSource(null)
                setRecognition(null)
                setHasUnsavedFormChanges(false)
                setStep('menu')
              }}
              onDirtyChange={() => setHasUnsavedFormChanges(true)}
            />
          </>
        )}

        {step === 'expense-review' && visibleExpenseDraft && (
          <>
            <DialogTitle className="pr-12 text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Review expense
            </DialogTitle>
            <DialogDescription className="mt-2 mb-6 text-sm leading-6 text-[var(--text-secondary)]">
              Check this draft before it joins your records.
            </DialogDescription>
            {!privacy.concealed && <ReviewExpense
              recognition={recognition}
              draft={visibleExpenseDraft}
              onEdit={() => {
                setConfirmError(null)
                setHasUnsavedFormChanges(false)
                setStep('expense')
              }}
              onConfirm={handleExpenseConfirm}
              isConfirming={isConfirming}
              error={confirmError}
            />}
          </>
        )}

        {step === 'exercise' && (
          <>
            <DialogTitle className="pr-12 text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              {fitnessCandidate ? 'Edit screenshot exercise' : exerciseTextCandidate ? 'Complete exercise' : 'Manual Exercise'}
            </DialogTitle>
            <DialogDescription className="mt-2 mb-6 text-sm leading-6 text-[var(--text-secondary)]">
              {fitnessCandidate
                ? 'Check all extracted fields before review. If the screenshot omits a date or time, confirm the default shown here.'
                : exerciseTextCandidate
                ? 'Check the fields we could read, then complete or correct this exercise before review.'
                : 'Capture the session essentials. Nothing is trusted until you confirm it.'}
            </DialogDescription>
            {fitnessCandidate?.issue && <p className="mb-4 text-sm text-[var(--text-secondary)]">{fitnessCandidate.issue}</p>}
            <ExerciseForm
              initialData={activeExerciseDraft?.data ?? fitnessCandidate ?? exerciseTextCandidate ?? undefined}
              submitLabel="Review"
              onSubmit={handleExerciseReview}
              onCancel={() => {
                setHasUnsavedFormChanges(false)
                setStep(activeExerciseDraft ? 'exercise-review' : exerciseTextCandidate ? 'exercise-text' : 'menu')
              }}
              onDirtyChange={(dirty) => setHasUnsavedFormChanges(dirty || Boolean(exerciseTextCandidate) || Boolean(fitnessCandidate))}
            />
          </>
        )}

        {step === 'exercise-text' && (
          <>
            <DialogTitle className="pr-12 text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Exercise text
            </DialogTitle>
            <DialogDescription className="mt-2 mb-6 text-sm leading-6 text-[var(--text-secondary)]">
              Describe one session, then review it before confirming.
            </DialogDescription>
            <ExerciseTextCaptureForm
              text={exerciseText}
              onTextChange={(value) => {
                setExerciseText(value)
                setExerciseTextError(null)
                setHasUnsavedFormChanges(value.length > 0)
              }}
              onContinue={handleExerciseTextContinue}
              onCancel={() => {
                setHasUnsavedFormChanges(false)
                setExerciseTextCandidate(null)
                setExerciseText('')
                setStep('menu')
              }}
              onManual={() => {
                setExerciseTextCandidate(null)
                setExerciseText('')
                setHasUnsavedFormChanges(false)
                setStep('exercise')
              }}
              error={exerciseTextError}
            />
          </>
        )}

        {step === 'exercise-screenshot' && !deviceOnly && (
          <>
            <DialogTitle className="pr-12 text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Fitness Screenshot
            </DialogTitle>
            <DialogDescription className="mt-2 mb-6 text-sm leading-6 text-[var(--text-secondary)]">
              Choose an Apple Fitness or Apple Health workout screenshot. Continue sends the image to Gemini. Check the details before confirming.
            </DialogDescription>
            <FitnessScreenshotCaptureForm onContinue={handleFitnessContinue}
              onCancel={() => { setHasUnsavedFormChanges(false); setStep('menu') }}
              onManual={() => { setFitnessCandidate(null); setHasUnsavedFormChanges(false); setStep('exercise') }}
              onDirtyChange={setHasUnsavedFormChanges} />
          </>
        )}

        {step === 'exercise-screenshot' && deviceOnly && <>
          <DialogTitle>Screenshot reading is off</DialogTitle>
          <DialogDescription>Use manual entry while cloud recognition is off.</DialogDescription>
          <Button onClick={() => { setHasUnsavedFormChanges(false); setStep('exercise') }}>Enter manually</Button>
        </>}

        {step === 'exercise-review' && visibleExerciseDraft && (
          <>
            <DialogTitle className="pr-12 text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Review exercise
            </DialogTitle>
            <DialogDescription className="mt-2 mb-6 text-sm leading-6 text-[var(--text-secondary)]">
              Check this draft before it joins your records.
            </DialogDescription>
            <ReviewExercise
              data={visibleExerciseDraft.data}
              onIntensityChange={(intensity) => updateExerciseDraft(visibleExerciseDraft.id, { ...visibleExerciseDraft.data, intensity })}
              onEdit={() => {
                setConfirmError(null)
                setHasUnsavedFormChanges(false)
                setStep('exercise')
              }}
              onConfirm={handleExerciseConfirm}
              isConfirming={isConfirming}
              error={confirmError}
            />
          </>
        )}
          </div>
        </div>
      </DialogContent>

      <Dialog open={discardConfirmationOpen} onOpenChange={setDiscardConfirmationOpen}>
        <DialogContent variant="confirmation" showCloseButton={false} className="sm:w-[min(28rem,calc(100vw-2rem))]">
          <DialogTitle className="text-xl font-semibold text-[var(--text-primary)]">
            Discard this draft?
          </DialogTitle>
          <DialogDescription className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">
            Your unconfirmed changes will be removed from this session.
          </DialogDescription>
          <div className="mt-7 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDiscardConfirmationOpen(false)}
            >
              Cancel
            </Button>
            <Button type="button" variant="danger" onClick={handleDiscard}>
              Discard
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {successMessage && (
        <div role="status" aria-live="polite" className="capture-success">
          {successMessage}
        </div>
      )}
    </Dialog>
  )
}
