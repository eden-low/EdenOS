import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import { collection, deleteDoc, doc, getCountFromServer, getDoc, getDocs, orderBy, query, serverTimestamp, setDoc, Timestamp, updateDoc } from 'firebase/firestore'

const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8')
const environment = await initializeTestEnvironment({ projectId: 'demo-edenos-rules', firestore: { rules } })

try {
  const alice = environment.authenticatedContext('alice').firestore()
  const anotherAliceDevice = environment.authenticatedContext('alice').firestore()
  const bob = environment.authenticatedContext('bob').firestore()
  const guest = environment.unauthenticatedContext().firestore()
  const anonymousUser = environment.authenticatedContext('anonymous-user', { firebase: { sign_in_provider: 'anonymous' } }).firestore()
  const path = 'users/alice/settings/preferences'
  const own = doc(alice, path)

  await assertSucceeds(getDoc(own))
  await assertFails(getDoc(doc(bob, path)))
  await assertFails(getDoc(doc(guest, path)))
  await assertSucceeds(setDoc(own, { bodyWeightKg: 70.5, updatedAt: serverTimestamp() }, { merge: true }))
  await assertSucceeds(setDoc(own, { heightCm: 175, updatedAt: serverTimestamp() }, { merge: true }))
  await assertSucceeds(setDoc(own, { monthlyBudgetSen: 20025, updatedAt: serverTimestamp() }, { merge: true }))
  await assertSucceeds(setDoc(own, { savingsGoalSen: 150050, updatedAt: serverTimestamp() }, { merge: true }))
  const saved = (await getDoc(own)).data()
  assert.equal(saved?.bodyWeightKg, 70.5)
  assert.equal(saved?.heightCm, 175)
  assert.equal(saved?.monthlyBudgetSen, 20025)
  assert.equal(saved?.savingsGoalSen, 150050)
  assert.equal((await getDoc(doc(anotherAliceDevice, path))).data()?.savingsGoalSen, 150050)
  await assertSucceeds(setDoc(own, { monthlyBudgetSen: 30000, updatedAt: serverTimestamp() }, { merge: true }))
  assert.equal((await getDoc(own)).data()?.monthlyBudgetSen, 30000)
  await assertFails(setDoc(doc(bob, path), { bodyWeightKg: 80, updatedAt: serverTimestamp() }, { merge: true }))
  await assertFails(setDoc(doc(guest, path), { bodyWeightKg: 80, updatedAt: serverTimestamp() }, { merge: true }))
  await assertFails(setDoc(own, { bodyWeightKg: 0, updatedAt: serverTimestamp() }, { merge: true }))
  await assertFails(setDoc(own, { heightCm: 175.5, updatedAt: serverTimestamp() }, { merge: true }))
  await assertFails(setDoc(own, { heightCm: 251, updatedAt: serverTimestamp() }, { merge: true }))
  await assertFails(setDoc(own, { monthlyBudgetSen: 1.5, updatedAt: serverTimestamp() }, { merge: true }))
  await assertFails(setDoc(own, { savingsGoalSen: -1, updatedAt: serverTimestamp() }, { merge: true }))
  await assertFails(setDoc(own, { admin: true, updatedAt: serverTimestamp() }, { merge: true }))

  const measurementPath = 'users/alice/bodyMeasurements/11111111-1111-4111-8111-111111111111'
  const measurement = doc(alice, measurementPath)
  await assertSucceeds(setDoc(measurement, { kind: 'weight', value: 68.5, recordedAt: serverTimestamp() }))
  const newerMeasurement = doc(alice, 'users/alice/bodyMeasurements/55555555-5555-4555-8555-555555555555')
  await assertSucceeds(setDoc(newerMeasurement, { kind: 'weight', value: 68.5, recordedAt: serverTimestamp() }))
  const chronological = await getDocs(query(collection(alice, 'users/alice/bodyMeasurements'), orderBy('recordedAt', 'desc')))
  assert.equal(chronological.docs[0].id, newerMeasurement.id)
  await assertSucceeds(getDoc(measurement))
  await assertSucceeds(getDocs(collection(anotherAliceDevice, 'users/alice/bodyMeasurements')))
  await assertFails(getDoc(doc(bob, measurementPath)))
  await assertFails(setDoc(doc(bob, 'users/alice/bodyMeasurements/22222222-2222-4222-8222-222222222222'),
    { kind: 'height', value: 170, recordedAt: serverTimestamp() }))
  await assertFails(updateDoc(measurement, { value: 69 }))
  await assertFails(deleteDoc(measurement))
  await assertFails(setDoc(doc(alice, 'users/alice/bodyMeasurements/33333333-3333-4333-8333-333333333333'),
    { kind: 'weight', value: 0, recordedAt: serverTimestamp() }))
  await assertFails(setDoc(doc(alice, 'users/alice/bodyMeasurements/44444444-4444-4444-8444-444444444444'),
    { kind: 'height', value: 175.5, recordedAt: serverTimestamp() }))

  const exercise = {
    activity: 'Badminton', durationSeconds: 1800, source: 'text',
    occurredAt: Timestamp.now(), createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  }
  await assertSucceeds(setDoc(doc(alice, 'users/alice/exercises/old'), exercise))
  await assertSucceeds(setDoc(doc(alice, 'users/alice/exercises/intense'), { ...exercise, intensity: 'vigorous' }))
  const screenshot = { ...exercise, source: 'fitness_screenshot', metricsSource: 'Apple Fitness',
    reportedActiveCaloriesKcal: 382, reportedTotalCaloriesKcal: 431,
    reportedAverageHeartRateBpm: 148, reportedSteps: 6150 }
  await assertSucceeds(setDoc(doc(alice, 'users/alice/exercises/screenshot'), screenshot))
  await assertFails(setDoc(doc(bob, 'users/alice/exercises/foreign-screenshot'), screenshot))
  await assertFails(setDoc(doc(alice, 'users/alice/exercises/bad-calories'), { ...screenshot, reportedActiveCaloriesKcal: -1 }))
  await assertFails(setDoc(doc(alice, 'users/alice/exercises/bad-heart'), { ...screenshot, reportedAverageHeartRateBpm: 'fast' }))
  await assertFails(setDoc(doc(alice, 'users/alice/exercises/bad-steps'), { ...screenshot, reportedSteps: 1.5 }))
  await assertFails(setDoc(doc(alice, 'users/alice/exercises/fake-manual'), { ...screenshot, source: 'manual' }))
  await assertFails(setDoc(doc(alice, 'users/alice/exercises/fake'), { ...exercise, estimatedCalories: 999 }))
  await assertFails(setDoc(doc(bob, 'users/alice/exercises/other'), exercise))

  const expense = {
    amountSen: 1234, category: 'food', title: 'Lunch', source: 'manual',
    occurredAt: Timestamp.now(), createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  }
  await assertSucceeds(setDoc(doc(alice, 'users/alice/expenses/lunch'), expense))
  await assertFails(setDoc(doc(bob, 'users/alice/expenses/other'), expense))

  const income = {
    amountSen: 500000, category: 'salary', description: 'Monthly salary',
    occurredAt: Timestamp.now(), createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  }
  const incomePath = 'users/alice/incomes/salary'
  await assertSucceeds(setDoc(doc(alice, incomePath), income))
  await assertSucceeds(getDoc(doc(alice, incomePath)))
  await assertFails(getDoc(doc(bob, incomePath)))
  await assertFails(setDoc(doc(bob, 'users/alice/incomes/foreign'), income))
  await assertFails(setDoc(doc(alice, 'users/alice/incomes/negative'), { ...income, amountSen: -1 }))
  await assertFails(setDoc(doc(alice, 'users/alice/incomes/fractional'), { ...income, amountSen: 12.5 }))
  await assertFails(setDoc(doc(alice, 'users/alice/incomes/bad-category'), { ...income, category: 'food' }))

  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'animes/sample-anime'), {
      externalId: 'sample-anime', title: 'Sample Anime', titleNormalized: 'sample anime',
      coverUrl: 'https://media.example/cover.jpg', mediaType: 'anime', genres: ['Fantasy'],
      status: 'completed', updatedAt: Timestamp.now(), filterKeys: ['mediaType:anime'],
    })
  })
  await assertSucceeds(getDoc(doc(alice, 'animes/sample-anime')))
  await assertSucceeds(getDocs(collection(anonymousUser, 'animes')))
  await assertFails(getDoc(doc(guest, 'animes/sample-anime')))
  await assertFails(setDoc(doc(alice, 'animes/client-write'), { title: 'Unsafe' }))
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'animeCatalogueStatus/current'), { catalogueCount: 11870, lastSuccessfulSyncAt: Timestamp.now() })
    await setDoc(doc(context.firestore(), 'animeSyncSourceMap/provider-item'), { provider: 'provider', providerItemId: '1', canonicalExternalId: 'sample-anime' })
    await setDoc(doc(context.firestore(), 'animeSyncState/sample-anime'), { indexHash: 'index', detailHash: 'detail', updatedAt: Timestamp.now() })
  })
  await assertSucceeds(getDoc(doc(alice, 'animeCatalogueStatus/current')))
  await assertSucceeds(getDoc(doc(anonymousUser, 'animeCatalogueStatus/current')))
  await assertFails(getDoc(doc(guest, 'animeCatalogueStatus/current')))
  await assertFails(getDocs(collection(alice, 'animeCatalogueStatus')))
  await assertFails(setDoc(doc(alice, 'animeCatalogueStatus/current'), { catalogueCount: 0 }))
  await assertFails(getDoc(doc(alice, 'animeSyncSourceMap/provider-item')))
  await assertFails(getDoc(doc(anonymousUser, 'animeSyncState/sample-anime')))
  await assertFails(setDoc(doc(alice, 'animeSyncSourceMap/client-write'), { provider: 'unsafe' }))

  const progress = {
    externalId: 'sample-anime', animeId: 'sample-anime', currentEpisode: 2,
    positionSeconds: 120.5, durationSeconds: 1440, watchedEpisodes: [1],
    trackingStatus: 'watching', updatedAt: serverTimestamp(), title: 'Sample Anime',
    coverUrl: 'https://media.example/cover.jpg', totalEpisodes: 12,
  }
  const progressPath = 'users/alice/animeWatchProgress/sample-anime'
  await assertSucceeds(setDoc(doc(alice, progressPath), progress))
  await assertSucceeds(setDoc(doc(alice, progressPath), { ...progress, trackingStatus: 'planned', updatedAt: serverTimestamp() }))
  await assertSucceeds(getDoc(doc(alice, progressPath)))
  await assertFails(getDoc(doc(bob, progressPath)))
  await assertFails(setDoc(doc(bob, progressPath), progress))
  await assertFails(setDoc(doc(alice, progressPath), { ...progress, positionSeconds: -1 }))
  await assertFails(setDoc(doc(alice, progressPath), { ...progress, watchedEpisodes: ['episode-1'] }))
  await assertFails(setDoc(doc(alice, progressPath), { ...progress, currentEpisode: 1.5 }))
  await assertSucceeds(setDoc(doc(alice, progressPath), { ...progress, currentEpisode: 1063306, updatedAt: serverTimestamp() }))
  await assertFails(setDoc(doc(alice, progressPath), { ...progress, currentEpisode: 3000000, updatedAt: serverTimestamp() }))
  await assertFails(setDoc(doc(alice, 'users/alice/animeWatchProgress/wrong-id'), progress))
  await assertSucceeds(setDoc(doc(alice, progressPath), { ...progress, currentEpisode: 3, updatedAt: serverTimestamp() }))
  const financeRule = { direction: 'expense', matchType: 'exact', pattern: 'mcdonald s', category: 'food', enabled: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }
  const financeRulePath = 'users/alice/financeRules/mcdonalds'
  await assertSucceeds(setDoc(doc(alice, financeRulePath), financeRule))
  await assertSucceeds(getDoc(doc(alice, financeRulePath)))
  await assertFails(getDoc(doc(bob, financeRulePath)))
  await assertFails(setDoc(doc(bob, 'users/alice/financeRules/foreign'), financeRule))
  await assertFails(setDoc(doc(alice, 'users/alice/financeRules/bad-category'), { ...financeRule, category: 'salary' }))
  await assertSucceeds(setDoc(doc(alice, financeRulePath), { ...financeRule, enabled: false, createdAt: (await getDoc(doc(alice, financeRulePath))).data().createdAt, updatedAt: serverTimestamp() }))
  const goalPath = 'users/alice/financeGoals/phone'
  const goal = { name: 'Phone', targetAmountSen: 500000, allocatedAmountSen: 280000, targetDate: null, status: 'active', createdAt: serverTimestamp(), updatedAt: serverTimestamp() }
  await assertSucceeds(setDoc(doc(alice, goalPath), goal))
  await assertSucceeds(getDoc(doc(alice, goalPath)))
  await assertFails(getDoc(doc(bob, goalPath)))
  await assertFails(setDoc(doc(bob, 'users/alice/financeGoals/foreign'), goal))
  const storedGoal = (await getDoc(doc(alice, goalPath))).data()
  await assertSucceeds(updateDoc(doc(alice, goalPath), { status: 'archived', createdAt: storedGoal.createdAt, updatedAt: serverTimestamp() }))
  await assertFails(deleteDoc(doc(alice, goalPath)))
  await assertFails(setDoc(doc(alice, 'users/alice/financeGoals/bad'), { ...goal, allocatedAmountSen: -1 }))
  const budgetPath = 'users/alice/financeBudgets/food'
  const budget = { name: 'Food', monthlyAmountSen: 100000, category: 'food', status: 'active', createdAt: serverTimestamp(), updatedAt: serverTimestamp() }
  await assertSucceeds(setDoc(doc(alice, budgetPath), budget))
  await assertSucceeds(getDocs(collection(alice, 'users/alice/financeBudgets')))
  await assertFails(getDoc(doc(bob, budgetPath)))
  await assertFails(setDoc(doc(alice, 'users/alice/financeBudgets/bad'), { ...budget, category: 'salary' }))
  await assertFails(deleteDoc(doc(alice, budgetPath)))
  const allocationPath = 'users/alice/financeGoalAllocations/phone-september'
  const allocation = { goalId: 'phone', amountSen: 30000, occurredAt: Timestamp.now(), createdAt: serverTimestamp() }
  await assertSucceeds(setDoc(doc(alice, allocationPath), allocation))
  await assertSucceeds(getDocs(collection(alice, 'users/alice/financeGoalAllocations')))
  await assertFails(getDoc(doc(bob, allocationPath)))
  await assertFails(setDoc(doc(bob, 'users/alice/financeGoalAllocations/foreign'), allocation))
  await assertFails(updateDoc(doc(alice, allocationPath), { amountSen: 50000 }))
  await assertFails(deleteDoc(doc(alice, allocationPath)))
  const review = { wentWell: 'Moved consistently', improve: 'Plan lunches', nextFocus: 'Three workouts', updatedAt: serverTimestamp() }
  const reviewPath = 'users/alice/weeklyReviews/2026-09-21'
  await assertSucceeds(setDoc(doc(alice, reviewPath), review))
  await assertSucceeds(getDoc(doc(alice, reviewPath)))
  await assertFails(getDoc(doc(bob, reviewPath)))
  await assertFails(getDocs(collection(alice, 'users/alice/weeklyReviews')))
  // An aggregate is also a list operation. Guest-switch safety checks must not
  // turn this rejection into an empty-data result or relax the Rules.
  await assertFails(getCountFromServer(collection(anonymousUser, 'users/anonymous-user/weeklyReviews')))
  await assertSucceeds(getCountFromServer(collection(anonymousUser, 'users/anonymous-user/expenses')))
  await assertFails(setDoc(doc(bob, 'users/alice/weeklyReviews/2026-09-21'), review))
  await assertFails(setDoc(doc(alice, 'users/alice/weeklyReviews/too-long'), { ...review, wentWell: 'x'.repeat(2001) }))
  // Server-only AI policy/usage paths must remain unreadable and unwritable even to their UID.
  for (const context of [alice, bob, anonymousUser, guest]) {
    for (const id of ['policy', 'leases', 'day_2026-12-09', 'month_2026-12', 'uid_alice_2026-12-09', 'req_example', 'recovery_example', 'retirement_example']) {
      await assertFails(getDoc(doc(context, '_imageAiGuard', id)))
      await assertFails(setDoc(doc(context, '_imageAiGuard', id), { spent: 0, enabled: true }))
      await assertFails(deleteDoc(doc(context, '_imageAiGuard', id)))
    }
    await assertFails(getDocs(collection(context, '_imageAiGuard')))
  }
  process.stdout.write('Firestore ownership, catalogue, progress, Finance rules, goals, budgets, allocations, Weekly Reviews, settings, and body measurements rules passed.\n')
} finally {
  await environment.cleanup()
}
