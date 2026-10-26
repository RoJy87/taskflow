import { Route, Routes } from 'react-router-dom';
import { ProjectsPage } from './pages/Projects';
import { BoardPage } from './pages/Board';
import { TaskPage } from './pages/Task';
import { SprintsPage } from './pages/Sprints';
import { ReportsPage } from './pages/Reports';
import { SearchPage } from './pages/Search';
import { NotificationsPage } from './pages/Notifications';
import { OrgSettingsPage } from './pages/OrgSettings';
import { ProjectSettingsPage } from './pages/ProjectSettings';
import { ProfilePage } from './pages/Profile';

export function WorkspaceRoutes() {
  return (
    <Routes>
      <Route index element={<ProjectsPage />} />
      <Route path="reports" element={<ReportsPage />} />
      <Route path="search" element={<SearchPage />} />
      <Route path="notifications" element={<NotificationsPage />} />
      <Route path="profile" element={<ProfilePage />} />
      <Route path="settings" element={<OrgSettingsPage />} />
      <Route path="projects/:projectId" element={<BoardPage />} />
      <Route path="projects/:projectId/list" element={<BoardPage />} />
      <Route path="projects/:projectId/tasks/:taskId" element={<TaskPage />} />
      <Route path="projects/:projectId/sprints" element={<SprintsPage />} />
      <Route path="projects/:projectId/settings" element={<ProjectSettingsPage />} />
    </Routes>
  );
}
