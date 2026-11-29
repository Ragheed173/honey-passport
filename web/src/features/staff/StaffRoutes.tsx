import { Outlet } from 'react-router';
import { StaffSession } from './session';

export default function StaffRoutes() {
  return <StaffSession><Outlet /></StaffSession>;
}
