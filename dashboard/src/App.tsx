import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppDataProvider } from "./lib/appdata";
import { AuthProvider } from "./lib/auth";
import { DashboardProvider } from "./lib/dashboard";
import { ProtectedLayout } from "./components/ProtectedLayout";
import { Login } from "./pages/Login";
import { Home } from "./pages/Home";
import { UserView } from "./pages/UserView";
import { AdminView } from "./pages/AdminView";
import { MapEditor } from "./pages/MapEditor";
import { MapReview } from "./pages/MapReview";
import { PairPage } from "./pages/PairPage";

export function App() {
  return (
    <AppDataProvider>
      <AuthProvider>
        <BrowserRouter>
          <DashboardProvider>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/pair" element={<PairPage />} />
              <Route element={<ProtectedLayout />}>
                <Route path="/" element={<Home />} />
                <Route path="/user" element={<UserView />} />
                <Route path="/admin" element={<AdminView />} />
                <Route path="/admin/map" element={<MapEditor />} />
                <Route path="/admin/review" element={<MapReview />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </DashboardProvider>
        </BrowserRouter>
      </AuthProvider>
    </AppDataProvider>
  );
}
