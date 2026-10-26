import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { Layout } from './components/Layout';
import { LoginPage, RegisterPage, ForgotPasswordPage, ResetPasswordPage, InvitePage, OnboardingPage } from './pages/Auth';
import { Spinner } from './components/ui';

function Protected({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <Spinner label="Starting Taskflow…" />;
  if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}

export function App() {
  const { status, organizations } = useAuth();

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/invite/:token" element={<InvitePage />} />
      <Route
        path="/onboarding"
        element={
          <Protected>
            <OnboardingPage />
          </Protected>
        }
      />
      <Route
        path="/org/:orgId/*"
        element={
          <Protected>
            <Layout />
          </Protected>
        }
      />
      <Route
        path="/"
        element={
          status === 'loading' ? (
            <Spinner />
          ) : status === 'anonymous' ? (
            <Navigate to="/login" replace />
          ) : organizations[0] ? (
            <Navigate to={`/org/${organizations[0].id}`} replace />
          ) : (
            <Navigate to="/onboarding" replace />
          )
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
