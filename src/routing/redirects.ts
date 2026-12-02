export const matchRedirect = ({
	source,
	pathname,
}: {
	source: string;
	pathname: string;
}) => {
	const wildcard = /\/:([A-Za-z_][A-Za-z0-9_]*)\*$/.exec(source);

	if (!wildcard) {
		if (source === pathname) {
			const result = { name: "", value: "" };
			return result;
		}

		return;
	}

	const prefix = source.slice(0, wildcard.index);
	if (pathname !== prefix && !pathname.startsWith(prefix + "/")) return;

	const capture = {
		name: wildcard[1],
		value: pathname.slice(prefix.length + 1),
	};

	return capture;
};
