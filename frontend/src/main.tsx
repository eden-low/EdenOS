import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { OfflineIndicator } from './components/layout/OfflineIndicator'
import { ConnectivityProvider } from './providers/ConnectivityProvider'
import { PwaProvider } from './pwa/PwaProvider'
import { FirebaseAuthProvider } from './state/FirebaseAuthProvider'
import { RecordsProvider } from './state/RecordsContext'
import { UserSettingsProvider } from './state/UserSettingsProvider'
import { AnimeProgressProvider } from './state/AnimeProgressProvider'
import { ThemeProvider } from './theme/ThemeProvider'
import { PrivacyLockProvider } from './privacy/PrivacyLockProvider'
import { FinanceRulesProvider } from './state/FinanceRulesProvider'
import { FinancePlanningProvider } from './state/FinancePlanningProvider'
import { GenesisBoot } from './boot/GenesisBoot'
import { GenesisLaunchProvider } from './boot/GenesisLaunchProvider'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
    <ConnectivityProvider>
      <PwaProvider>
        <GenesisLaunchProvider>
        <OfflineIndicator />
        <FirebaseAuthProvider>
          <PrivacyLockProvider>
            <RecordsProvider>
              <UserSettingsProvider>
                <FinancePlanningProvider>
                  <FinanceRulesProvider>
                    <AnimeProgressProvider>
                      <GenesisBoot><App /></GenesisBoot>
                    </AnimeProgressProvider>
                  </FinanceRulesProvider>
                </FinancePlanningProvider>
              </UserSettingsProvider>
            </RecordsProvider>
          </PrivacyLockProvider>
        </FirebaseAuthProvider>
        </GenesisLaunchProvider>
      </PwaProvider>
    </ConnectivityProvider>
    </ThemeProvider>
  </StrictMode>,
)
