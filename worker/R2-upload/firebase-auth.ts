// import type { Env } from './types';

interface FirebaseAuthUser {
	localId: string;
	email?: string;
	emailVerified?: boolean;
	displayName?: string;
	photoUrl?: string;
	disabled?: boolean;
}

interface FirebaseLookupResponse {
	users?: FirebaseAuthUser[];
	error?: {
		message?: string;
	};
}

export interface VerifiedUser {
	uid: string;
	email?: string;
	emailVerified: boolean;
	displayName?: string;
	photoUrl?: string;
}

export async function verifyFirebaseIdToken(env: Env, idToken: string): Promise<VerifiedUser | null> {
	const host = env.FIREBASE_AUTH_EMULATOR_HOST;

	const baseUrl = host ? `${host}/identitytoolkit.googleapis.com/v1` : 'https://identitytoolkit.googleapis.com/v1';

	const url = new URL(`${baseUrl}/accounts:lookup`);

	url.searchParams.set('key', env.FIREBASE_API_KEY);
	console.log('idToken :>> ', idToken);
	const response = await fetch(url.toString(), {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
		},
		body: JSON.stringify({
			idToken,
		}),
	});

	
	if (!response.ok) {
		if (response.status === 400 || response.status === 401) {
			return null;
		}

		throw new Error(`Firebase token verification failed (${response.status}).`);
	}

	const result = (await response.json()) as FirebaseLookupResponse;
    console.log('result :>> ', result);
	const user = result.users?.[0];

	//   if (!user || user.disabled || !user.localId) {
	//     return null;
	//   }
	console.log('user :>> ', user);
	// return user;

	return {
		uid: user.localId,
		email: user.email,
		emailVerified: user.emailVerified ?? false,
		displayName: user.displayName,
		photoUrl: user.photoUrl,
	};
}
