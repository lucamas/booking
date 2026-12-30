import { router } from 'expo-router';
import { PasswordForm } from '../lib/password-form';
import { Bar } from '../lib/ui';

export default function Password() { return <><Bar back="Profilo" title="Password" /><PasswordForm done={() => router.back()} /></>; }
