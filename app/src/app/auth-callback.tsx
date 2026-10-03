import { Redirect } from 'expo-router';

// dealz://auth-callback opens the app when Google sign-in finishes; auth.tsx reads the code
// from the browser result, so this route only has to land somewhere.
export default function AuthCallback() {
  return <Redirect href="/" />;
}
